"""Datenquellen für die Entwaldungsprüfung. Alle liefern dasselbe Analyse-Objekt; classify() entscheidet.

  - WhispProvider: Whisp-API (FAO / Forest Data Partnership). Konvergenz von JRC GFC2020, Hansen GFC, JRC TMF,
    RADD (Sentinel-1), GLAD-L, GLAD-S2. Benötigt WHISP_API_KEY (SETUP-CREDENTIALS.md).
  - RasterProvider: lokal vorbereitete Raster-Ausschnitte (Cloud-Optimized GeoTIFF) wie in Chacra Clara.
    Läuft ohne Internet und ohne Kosten, braucht aber vorab erzeugte Ausschnitte (scripts/prepare_rasters.md).
  - MockProvider: deterministische synthetische Evidenz. Nur für Demo/Tests; Ergebnis ist klar als MOCK markiert.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
from dataclasses import dataclass, field

import httpx
from shapely.geometry import Point, mapping, shape
import numpy as np
import shapely
from pyproj import Transformer

from .classify import Evidence, Natural, whisp_pcrop_risk

CUTOFF_YEAR = 2020


@dataclass
class Analysis:
    plot_ha: float
    forest_2020_ha: float
    evidence: list[Evidence]
    agreed_loss_ha: float
    loss_on_prior_farm_pct: float
    loss_outside_forest_ha: float
    natural: Natural
    datasets: list[dict]
    provider: str
    whisp_risk: str | None = None
    raw: dict = field(default_factory=dict)


def analysis_geometry(geom, declared_ha: float | None):
    """Punkte werden als Kreis mit der angegebenen Fläche (oder 1 ha) analysiert (wie Chacra Clara)."""
    if not isinstance(geom, Point):
        return geom
    area = declared_ha if declared_ha and declared_ha > 0 else 1.0
    r = math.sqrt(area * 10_000 / math.pi)
    zone = int((geom.x + 180) // 6) + 1
    utm = f"EPSG:{32700 + zone if geom.y < 0 else 32600 + zone}"
    return _reproject(_reproject(geom, "EPSG:4326", utm).buffer(r, quad_segs=32), utm, "EPSG:4326")


def geodesic_area_ha(geom) -> float:
    c = geom.centroid
    zone = int((c.x + 180) // 6) + 1
    utm = f"EPSG:{32700 + zone if c.y < 0 else 32600 + zone}"
    return _reproject(geom, "EPSG:4326", utm).area / 10_000


def _reproject(geom, src: str, dst: str):
    t = Transformer.from_crs(src, dst, always_xy=True)
    return shapely.transform(geom, lambda xy: np.column_stack(t.transform(xy[:, 0], xy[:, 1])))


class MockProvider:
    name = "mock"
    version = "mock-1"

    def analyze(self, plot_id: str, geom, declared_ha: float | None, crop: str) -> Analysis:
        g = analysis_geometry(geom, declared_ha)
        area = geodesic_area_ha(g)
        h = int(hashlib.sha256(plot_id.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
        forest = round(area * (0.2 + 0.6 * h), 3)
        scenario = "clean" if h < 0.80 else "one_sensor" if h < 0.90 else "shade" if h < 0.96 else "possible"
        loss = {"clean": 0.0, "one_sensor": 0.4, "shade": 0.6, "possible": max(0.8, area * 0.3)}[scenario]
        ev = [
            Evidence("Hansen GFC (Landsat, 30 m) [MOCK]", "Landsat", True, 2025, loss, loss, {2023: loss} if loss else {}),
            Evidence("GLAD-S2 (Sentinel-2, 10 m) [MOCK]", "Sentinel-2", True, 2026, loss if scenario in ("shade", "possible") else 0.0, loss, {2023: loss} if scenario in ("shade", "possible") else {}),
            Evidence("RADD (Sentinel-1, 10 m) [MOCK]", "Sentinel-1", True, 2026, loss if scenario == "possible" else 0.0, loss, {2023: loss} if scenario == "possible" else {}),
        ]
        agreed = loss if scenario in ("shade", "possible") else 0.0
        nat = Natural(available=True, natural_forest_ha=forest if scenario == "possible" else forest * 0.2,
                      loss_in_natural_ha=agreed if scenario == "possible" else 0.05,
                      shade_likely=scenario == "shade", shade_reasons=["probabilidad media de café o cacao alta [MOCK]"] if scenario == "shade" else [])
        return Analysis(area, forest, ev, agreed, 0.0, 0.0, nat,
                        [{"name": "MOCK – sin datos satelitales reales", "version": self.version}], self.name, None, {"scenario": scenario})


# Spalten der Whisp-Ausgabe (openforis-whisp, lookup_datasets.csv, Stand Dez. 2026)
WHISP_LOSS = [
    ("GFC_loss_year_", "Hansen GFC (Landsat)", "Landsat", 2025),
    ("TMF_def_", "JRC TMF deforestación (Landsat)", "Landsat", 2025),
    ("GLAD-L_year_", "GLAD-L alertas (Landsat)", "Landsat", 2026),
    ("GLAD-S2_year_", "GLAD-S2 alertas (Sentinel-2)", "Sentinel-2", 2026),
    ("RADD_year_", "RADD alertas (Sentinel-1)", "Sentinel-1", 2026),
]


def whisp_to_analysis(props: dict, plot_ha: float, provider_version: str) -> Analysis:
    """Bildet eine Whisp-Ergebniszeile (Flächen in ha) auf die Analyse ab.
    Whisp liefert Flächen je Datensatz, keine Pixel-Schnittmengen. Daher Näherungen:
      - Verlust "in Wald 2020" = min(Verlust, EUFO_2020)
      - übereinstimmender Verlust zweier Sensoren = zweitgrößter Sensor-Maximalwert
      - natürlicher Wald 2020 = max(GLAD_Primary, TMF_undist)
      - Schattenkultur wahrscheinlich, wenn Coffee_FDaP + Cocoa_FDaP > 50 % der Fläche
    """
    num = lambda k: float(props.get(k) or 0.0)  # noqa: E731
    unit_pct = str(props.get("Unit", "ha")).lower().startswith("perc")
    area = num("Area") or plot_ha
    to_ha = (lambda v: v * area / 100) if unit_pct else (lambda v: v)
    forest = to_ha(num("EUFO_2020"))
    ev: list[Evidence] = []
    per_sensor: dict[str, float] = {}
    for prefix, label, sensor, until in WHISP_LOSS:
        keys = [k for k in props if k.startswith(prefix) and re.search(r"(\d{4})$", k)]
        if not keys:
            ev.append(Evidence(label, sensor, False, until, note="no incluido en la respuesta"))
            continue
        years = {int(k[-4:]): round(to_ha(num(k)), 3) for k in keys if int(k[-4:]) > CUTOFF_YEAR and num(k) > 0}
        total = sum(years.values())
        in_forest = min(total, forest)
        ev.append(Evidence(label, sensor, True, max(int(k[-4:]) for k in keys), round(in_forest, 3), round(total, 3), years))
        per_sensor[sensor] = max(per_sensor.get(sensor, 0.0), in_forest)
    vals = sorted(per_sensor.values(), reverse=True)
    agreed = vals[1] if len(vals) >= 2 else 0.0
    natural_ha = max(to_ha(num("GLAD_Primary")), to_ha(num("TMF_undist")))
    crop_ha = to_ha(num("Coffee_FDaP")) + to_ha(num("Cocoa_FDaP"))
    shade = area > 0 and crop_ha / area > 0.5
    nat = Natural(available=any(k in props for k in ("GLAD_Primary", "TMF_undist")), natural_forest_ha=round(natural_ha, 3),
                  loss_in_natural_ha=round(min(agreed, natural_ha), 3), shade_likely=shade,
                  shade_reasons=[f"{crop_ha:.2f} ha de la parcela figuran como café/cacao en Forest Data Partnership"] if shade else [])
    outside = max([e.loss_total_ha - e.loss_in_forest_ha for e in ev if e.available], default=0.0)
    ind = lambda k: str(props.get(k, "")).lower() == "yes"  # noqa: E731
    risk = props.get("risk_pcrop") or (whisp_pcrop_risk(ind("Ind_01_treecover"), ind("Ind_02_commodities"), ind("Ind_03_disturbance_before_2020"), ind("Ind_04_disturbance_after_2020"))
                                       if "Ind_01_treecover" in props else None)
    datasets = [{"name": "JRC GFC2020 (EUFO_2020)", "version": "v2"}] + [{"name": e.source, "until": e.covers_until} for e in ev if e.available]
    return Analysis(area, forest, ev, agreed, 0.0, outside, nat, datasets, "whisp", risk, {"whisp_version": provider_version})


class WhispProvider:
    name = "whisp"

    def __init__(self, api_key: str | None = None, url: str | None = None):
        self.api_key = api_key or os.environ.get("WHISP_API_KEY", "")
        self.url = url or os.environ.get("WHISP_API_URL", "https://whisp.openforis.org/api/submit/geojson")
        if not self.api_key:
            raise RuntimeError("WHISP_API_KEY fehlt (SETUP-CREDENTIALS.md)")
        self.version = "whisp-api"

    def analyze(self, plot_id: str, geom, declared_ha: float | None, crop: str) -> Analysis:
        g = analysis_geometry(geom, declared_ha)
        fc = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"external_id": plot_id}, "geometry": mapping(g)}]}
        r = httpx.post(self.url, json=fc, headers={"X-API-KEY": self.api_key, "accept": "application/json"}, timeout=120)
        r.raise_for_status()
        data = r.json()
        feats = (data.get("data") or data).get("features", [])
        if not feats:
            raise RuntimeError(f"Whisp: leere Antwort {json.dumps(data)[:300]}")
        return whisp_to_analysis(feats[0].get("properties", {}), geodesic_area_ha(g), self.version)


def make_provider():
    kind = os.environ.get("DEFORESTATION_PROVIDER", "mock")
    if kind == "whisp":
        return WhispProvider()
    if kind == "raster":
        from .raster import RasterProvider
        return RasterProvider(os.environ.get("RASTER_DIR", "/data/rasters"))
    return MockProvider()


def parse_geojson(text: str):
    return shape(json.loads(text))
