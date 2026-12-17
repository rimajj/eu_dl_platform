"""Lokale Raster-Analyse (ohne Internet, ohne Kosten). Portiert aus Chacra Clara (chacra/satelite.py, MIT).

Erwartete Struktur (eine Zone = ein rechteckiger Ausschnitt, alle Ebenen auf demselben Raster):
  RASTER_DIR/zonas.json                     {"zona": {"bbox": [W,S,E,N], "nombre": "..."}}
  RASTER_DIR/<zona>/jrc_bosque2020.tif      1 = Wald 2020 (JRC GFC2020, CC BY 4.0)
  RASTER_DIR/<zona>/hansen_perdida.tif      Verlustjahr - 2000 (Hansen GFC)
  RASTER_DIR/<zona>/geobosques_perdida.tif  Verlustjahr - 2000 (Geobosques MINAM)
  RASTER_DIR/<zona>/alertas_perdida.tif     Jahr - 2000 (GLAD-S2)
  RASTER_DIR/<zona>/radd_perdida.tif        Jahr - 2000 (RADD, optional)
  RASTER_DIR/<zona>/worldcover2020.tif      ESA WorldCover 2020
  RASTER_DIR/<zona>/natural2020.tif         Natural Forests of the World 2020 (0–100, optional)
  RASTER_DIR/<zona>/altura2020.tif          Kronenhöhe 2020 in m (optional)
Erzeugung: scripts/prepare_rasters.md (Google Earth Engine oder direkte Downloads).
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from .classify import Evidence, Natural
from .providers import Analysis, analysis_geometry

CUTOFF = 2020
NODATA = 255
NON_FOREST_WC = [20, 30, 40, 50, 60]
SOURCES = [
    ("hansen", "Hansen/UMD (Landsat, 30 m)", "Landsat", 2025, "hansen_perdida.tif"),
    ("geobosques", "Geobosques MINAM (Landsat, 30 m)", "Landsat", 2025, "geobosques_perdida.tif"),
    ("alertas", "GLAD-S2 (Sentinel-2, 10 m)", "Sentinel-2", 2026, "alertas_perdida.tif"),
    ("radd", "RADD (Sentinel-1, 10 m)", "Sentinel-1", 2026, "radd_perdida.tif"),
]


def _dilate(a: np.ndarray) -> np.ndarray:
    out = a.copy()
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            out |= np.roll(np.roll(a, dy, axis=0), dx, axis=1)
    return out


class RasterProvider:
    name = "raster"
    version = "raster-1"

    def __init__(self, root: str):
        import rasterio  # noqa: F401  (optionale Abhängigkeit)
        self.root = Path(root)
        zf = self.root / "zonas.json"
        self.zones = json.loads(zf.read_text()) if zf.exists() else {}

    def _zone(self, g):
        c = g.centroid
        for k, z in self.zones.items():
            w, s, e, n = z["bbox"]
            if w <= c.x <= e and s <= c.y <= n:
                return k
        return None

    def _read(self, zone, name, g):
        import rasterio
        from rasterio.mask import mask
        from shapely.geometry import mapping
        p = self.root / zone / name
        if not p.exists():
            return None, None
        with rasterio.open(p) as src:
            data, _ = mask(src, [mapping(g)], crop=True, all_touched=False, filled=False)
        band = data[0]
        return np.ma.getdata(band), ~np.ma.getmaskarray(band)

    def analyze(self, plot_id: str, geom, declared_ha: float | None, crop: str) -> Analysis:
        import rasterio
        g = analysis_geometry(geom, declared_ha)
        zone = self._zone(g)
        if zone is None:
            raise RuntimeError("Parzelle liegt außerhalb der vorbereiteten Raster-Zonen")
        with rasterio.open(self.root / zone / "jrc_bosque2020.tif") as src:
            dx, dy = src.res
        lat = g.centroid.y
        ha_px = dx * 111_320 * math.cos(math.radians(lat)) * dy * 110_574 / 10_000
        forest, inside = self._read(zone, "jrc_bosque2020.tif", g)
        if forest is None or inside.sum() == 0:
            raise RuntimeError("Parzelle zu klein für das 10-m-Raster")
        area = inside.sum() * ha_px
        is_forest = inside & (forest == 1)
        wc, _ = self._read(zone, "worldcover2020.tif", g)
        ev, losses = [], {}
        for key, label, sensor, until, fname in SOURCES:
            yr, _ = self._read(zone, fname, g)
            if yr is None:
                ev.append(Evidence(label, sensor, False, until, note="Sin datos en esta zona."))
                continue
            loss = inside & (yr > CUTOFF - 2000) & (yr != NODATA)
            lf = loss & is_forest
            years = {int(a) + 2000: round(float((lf & (yr == a)).sum() * ha_px), 3) for a in np.unique(yr[lf])}
            ev.append(Evidence(label, sensor, True, until, round(float(lf.sum() * ha_px), 3), round(float(loss.sum() * ha_px), 3), years))
            losses[key] = (sensor, loss, lf)
        years_with_loss = [y for e in ev for y, h in e.years.items() if h >= 0.05]
        if years_with_loss:
            last = max(years_with_loss)
            for e in ev:
                if e.available and e.loss_in_forest_ha < 0.05 and e.covers_until < last:
                    e.no_data_for_period = True
                    e.note = f"Sin datos para ese periodo: cubre solo hasta {e.covers_until}."
        empty = np.zeros_like(inside)
        landsat = np.logical_or.reduce([v[2] for v in losses.values() if v[0] == "Landsat"] or [empty])
        other = np.logical_or.reduce([v[2] for v in losses.values() if v[0] != "Landsat"] or [empty])
        agreed = landsat & _dilate(other)
        total = np.logical_or.reduce([v[1] for v in losses.values()] or [empty])
        prior = 100 * (total & np.isin(wc, NON_FOREST_WC)).sum() / total.sum() if wc is not None and total.sum() else 0.0
        outside = max([e.loss_total_ha - e.loss_in_forest_ha for e in ev if e.available], default=0.0)
        nat_layer, _ = self._read(zone, "natural2020.tif", g)
        height, _ = self._read(zone, "altura2020.tif", g)
        nat = Natural(available=nat_layer is not None)
        if nat_layer is not None:
            valid = inside & (nat_layer != NODATA)
            is_nat = valid & (nat_layer >= 50)
            nat.natural_forest_ha = round(float(is_nat.sum() * ha_px), 3)
            nat.loss_in_natural_ha = round(float((agreed & is_nat).sum() * ha_px), 3)
            zone_m = agreed if agreed.any() else is_forest
            if height is not None and (zone_m & (height != NODATA)).any():
                nat.mean_height_m = round(float(height[zone_m & (height != NODATA)].mean()), 1)
                if nat.mean_height_m < 20:
                    nat.shade_likely = True
                    nat.shade_reasons.append(f"el dosel de 2020 mide en promedio {nat.mean_height_m:.0f} m")
            if zone_m.any() and 100 * (zone_m & is_nat).sum() / zone_m.sum() < 50:
                nat.shade_likely = True
                nat.shade_reasons.append("menos de la mitad de esa área era bosque natural en 2020")
        datasets = [{"name": "JRC GFC2020", "version": "v2"}] + [{"name": e.source, "until": e.covers_until} for e in ev if e.available]
        return Analysis(round(float(area), 3), round(float(is_forest.sum() * ha_px), 3), ev, round(float(agreed.sum() * ha_px), 3), float(prior), outside, nat, datasets, self.name)
