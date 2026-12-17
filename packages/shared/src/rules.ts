// Prüfregeln für Parzellen. Laufen offline im Handy und auf dem Server identisch.
// Grundlage: VO (EU) 2023/1115 Art. 2 Nr. 28, Art. 9; EUDR-API "geojson-description" und "validation-rules";
// Schwellen teils aus Chacra Clara (MIT) übernommen.
import kinks from '@turf/kinks';
import intersect from '@turf/intersect';
import booleanIntersects from '@turf/boolean-intersects';
import { featureCollection, feature } from '@turf/helpers';
import type { Feature, Polygon as GJPolygon, MultiPolygon as GJMultiPolygon } from 'geojson';
import { areaHa, distanceM, inPeru, maxDecimalsInGeometry, maxDecimalsInText, suspectDmsAsDecimal } from './geo.js';
import type { Geometry, Issue, PlotInput, Position, Severity } from './types.js';

export const RULES = {
  POINT_MAX_HA: 4,
  MIN_DECIMALS: 6,
  MAX_AREA_HA: 200,
  MIN_AREA_HA: 0.01,
  AREA_WARN_PCT: 20,
  AREA_ERROR_PCT: 50,
  OVERLAP_MIN_M2: 100,
  DUPLICATE_POINT_M: 5,
  SHARED_POINT_M: 30,
  SHARED_POINT_MIN_FARMERS: 3,
  GPS_ACCURACY_WARN_M: 15,
  SPIKE_MAX_ANGLE_DEG: 15,
  // Ertrag (kg/ha/Jahr). Kaffee: Pergamino, Peru-Mittel ~ 700–900 kg/ha; > 3 000 kaum erreichbar.
  // Kakao: Bohnen trocken, Peru-Mittel ~ 800 kg/ha; > 2 500 kaum erreichbar.
  YIELD_MAX: { coffee: 3000, cocoa: 2500 } as Record<string, number>,
  YIELD_WARN: { coffee: 2000, cocoa: 1800 } as Record<string, number>,
} as const;

function issue(code: string, severity: Severity, params?: Issue['params']): Issue {
  return { code, severity, messageKey: `rule.${code}`, params };
}

function allPositions(g: Geometry): Position[] {
  switch (g.type) {
    case 'Point': return [g.coordinates];
    case 'MultiPoint': return g.coordinates;
    case 'Polygon': return g.coordinates.flat();
    case 'MultiPolygon': return g.coordinates.flat(2);
    case 'LineString': return g.coordinates;
    case 'MultiLineString': return g.coordinates.flat();
    case 'GeometryCollection': return g.geometries.flatMap(allPositions);
  }
}

function rings(g: Geometry): Position[][] {
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  return [];
}

function angleDeg(a: Position, b: Position, c: Position): number {
  // Winkel am Punkt b in einem lokalen metrischen System
  const k = Math.cos((b[1] * Math.PI) / 180);
  const v1 = [(a[0] - b[0]) * k, a[1] - b[1]];
  const v2 = [(c[0] - b[0]) * k, c[1] - b[1]];
  const dot = v1[0] * v2[0] + v1[1] * v2[1];
  const n = Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]);
  if (n === 0) return 180;
  return (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
}

/** Regeln, die nur die einzelne Parzelle betreffen. */
export function validatePlot(p: PlotInput): Issue[] {
  const out: Issue[] = [];
  const g = p.geometry;
  if (!g) {
    out.push(issue('GEOM_MISSING', 'error'));
    return out;
  }

  // 1. Geometrietyp
  if (g.type === 'LineString' || g.type === 'MultiLineString') {
    out.push(issue('GEOM_TYPE_NOT_ALLOWED', 'error', { type: g.type }));
    return out;
  }

  const pos = allPositions(g);
  // 2. Wertebereich, vertauschte Achsen, außerhalb Perus
  for (const [lon, lat] of pos) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      out.push(issue('COORD_OUT_OF_RANGE', 'error'));
      return out;
    }
  }
  const outside = pos.filter(([lon, lat]) => !inPeru(lon, lat));
  if (outside.length) {
    const [lon, lat] = outside[0];
    if (inPeru(lat, lon)) out.push(issue('COORD_SWAPPED', 'error'));
    else if (inPeru(-Math.abs(lon), -Math.abs(lat))) out.push(issue('COORD_SIGN_MISSING', 'error'));
    else out.push(issue('COORD_OUTSIDE_PERU', 'error', { lat: lat.toFixed(6), lon: lon.toFixed(6) }));
  }

  // 3. Präzision (mindestens 6 Nachkommastellen)
  const decimals = p.rawCoordinates ? maxDecimalsInText(p.rawCoordinates) : maxDecimalsInGeometry(g);
  if (decimals < RULES.MIN_DECIMALS) out.push(issue('COORD_PRECISION', 'error', { decimals, min: RULES.MIN_DECIMALS }));

  // 4. Grad-Minuten als Dezimalgrad (nur bei Punkten aus Text sinnvoll prüfbar)
  if (g.type === 'Point') {
    const rawParts = p.rawCoordinates?.split(/[;,\s]+/).filter((x) => /\d/.test(x));
    const [lon, lat] = g.coordinates;
    const latS = suspectDmsAsDecimal(lat, rawParts?.find((x) => Math.abs(Number(x) - lat) < 1e-9));
    const lonS = suspectDmsAsDecimal(lon, rawParts?.find((x) => Math.abs(Number(x) - lon) < 1e-9));
    if (p.rawCoordinates && latS.likely && lonS.likely && decimals <= 4) {
      out.push(issue('COORD_DMS_AS_DECIMAL', 'warning', { lat: latS.alternative.toFixed(6), lon: lonS.alternative.toFixed(6) }));
    }
  }

  // 5. Polygon-Regeln
  const area = areaHa(g);
  if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    for (const poly of polys) {
      if (poly.length > 1) out.push(issue('GEOM_HOLES', 'error'));
      const ring = poly[0];
      if (ring.length < 4) { out.push(issue('GEOM_TOO_FEW_VERTICES', 'error')); continue; }
      const f = ring[0], l = ring[ring.length - 1];
      if (f[0] !== l[0] || f[1] !== l[1]) out.push(issue('GEOM_NOT_CLOSED', 'error'));
    }
    if (!out.some((i) => i.code === 'GEOM_TOO_FEW_VERTICES' || i.code === 'GEOM_NOT_CLOSED')) {
      const k = kinks(g as GJPolygon);
      if (k.features.length) out.push(issue('GEOM_SELF_INTERSECTION', 'error', { count: k.features.length }));
      // GPS-Spitzen: sehr spitze Winkel
      for (const ring of rings(g)) {
        const pts = ring.slice(0, -1);
        let spikes = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
          if (angleDeg(a, b, c) < RULES.SPIKE_MAX_ANGLE_DEG && distanceM(a, b) > 10) spikes++;
        }
        if (spikes) out.push(issue('GEOM_SPIKE', 'warning', { count: spikes }));
      }
    }
    if (area < RULES.MIN_AREA_HA) out.push(issue('AREA_TOO_SMALL', 'error', { area: area.toFixed(4) }));
  }

  // 6. Punkt bei > 4 ha
  const declared = p.declaredAreaHa ?? null;
  if ((g.type === 'Point' || g.type === 'MultiPoint') && declared != null && declared > RULES.POINT_MAX_HA) {
    out.push(issue('GEOM_POLYGON_REQUIRED', 'error', { declared, max: RULES.POINT_MAX_HA }));
  }
  if ((g.type === 'Point' || g.type === 'MultiPoint') && declared == null) {
    out.push(issue('AREA_DECLARED_MISSING', 'warning'));
  }

  // 7. Fläche
  const effective = g.type === 'Polygon' || g.type === 'MultiPolygon' ? area : declared ?? 0;
  if (effective > RULES.MAX_AREA_HA) out.push(issue('AREA_IMPLAUSIBLE', 'error', { area: effective.toFixed(2) }));
  if ((g.type === 'Polygon' || g.type === 'MultiPolygon') && declared && declared > 0) {
    const diffPct = (100 * Math.abs(area - declared)) / declared;
    if (diffPct > RULES.AREA_ERROR_PCT) out.push(issue('AREA_MISMATCH', 'error', { measured: area.toFixed(2), declared, pct: Math.round(diffPct) }));
    else if (diffPct > RULES.AREA_WARN_PCT) out.push(issue('AREA_MISMATCH', 'warning', { measured: area.toFixed(2), declared, pct: Math.round(diffPct) }));
  }

  // 8. GPS-Genauigkeit
  if (p.accuracyM != null && p.accuracyM > RULES.GPS_ACCURACY_WARN_M) {
    out.push(issue('GPS_LOW_ACCURACY', 'warning', { accuracy: Math.round(p.accuracyM) }));
  }

  // 9. Ertrag pro ha
  const ha = effective > 0 ? effective : declared ?? 0;
  if (p.expectedYieldKg != null && ha > 0 && p.crop) {
    const perHa = p.expectedYieldKg / ha;
    if (perHa > RULES.YIELD_MAX[p.crop]) out.push(issue('YIELD_IMPLAUSIBLE', 'error', { perHa: Math.round(perHa), max: RULES.YIELD_MAX[p.crop] }));
    else if (perHa > RULES.YIELD_WARN[p.crop]) out.push(issue('YIELD_HIGH', 'warning', { perHa: Math.round(perHa) }));
  }

  // 10. Pflanzjahr
  if (p.plantingYear != null) {
    const y = new Date().getFullYear();
    if (p.plantingYear < 1950 || p.plantingYear > y) out.push(issue('PLANTING_YEAR_INVALID', 'warning', { year: p.plantingYear }));
    else if (p.plantingYear > 2020) out.push(issue('PLANTED_AFTER_CUTOFF', 'info', { year: p.plantingYear }));
  }
  return out;
}

export interface PlotForSet extends PlotInput { id: string; farmerId?: string }

/**
 * Regeln über mehrere Parzellen: Überlappung, Duplikate, gemeinsame "Dorfkoordinate".
 * Gibt eine Map Parzellen-ID → Issues zurück. O(n²) mit BBox-Vorfilter; für eine Kooperative
 * (einige tausend Parzellen) ausreichend. Der Server nutzt zusätzlich PostGIS-Indizes.
 */
export function validatePlotSet(plots: PlotForSet[], villages: { name: string; lon: number; lat: number }[] = []): Map<string, Issue[]> {
  const res = new Map<string, Issue[]>();
  const add = (id: string, i: Issue) => { const a = res.get(id) ?? []; a.push(i); res.set(id, a); };
  const withGeom = plots.filter((p) => p.geometry && !hasBlockingGeometryError(p));
  const bbox = (g: Geometry) => {
    const pts = allPositions(g);
    return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  };
  const boxes = withGeom.map((p) => bbox(p.geometry!));
  const pad = 0.0005; // ~50 m

  for (let i = 0; i < withGeom.length; i++) {
    for (let j = i + 1; j < withGeom.length; j++) {
      const A = boxes[i], B = boxes[j];
      if (A[0] - pad > B[2] || B[0] - pad > A[2] || A[1] - pad > B[3] || B[1] - pad > A[3]) continue;
      const a = withGeom[i], b = withGeom[j];
      const ga = a.geometry!, gb = b.geometry!;
      if (ga.type === 'Point' && gb.type === 'Point') {
        const d = distanceM(ga.coordinates, gb.coordinates);
        if (d < RULES.DUPLICATE_POINT_M) {
          add(a.id, issue('DUPLICATE', 'error', { other: b.code ?? b.id }));
          add(b.id, issue('DUPLICATE', 'error', { other: a.code ?? a.id }));
        }
        continue;
      }
      const isPoly = (g: Geometry) => g.type === 'Polygon' || g.type === 'MultiPolygon';
      if (isPoly(ga) && isPoly(gb)) {
        if (!booleanIntersects(ga as GJPolygon, gb as GJPolygon)) continue;
        const inter = intersect(featureCollection([feature(ga as GJPolygon), feature(gb as GJPolygon)]) as never) as Feature<GJPolygon | GJMultiPolygon> | null;
        if (!inter) continue;
        const m2 = areaHa(inter.geometry) * 10_000;
        if (m2 < RULES.OVERLAP_MIN_M2) continue;
        const smaller = Math.min(areaHa(ga), areaHa(gb)) * 10_000;
        if (m2 / smaller > 0.9) {
          add(a.id, issue('DUPLICATE', 'error', { other: b.code ?? b.id }));
          add(b.id, issue('DUPLICATE', 'error', { other: a.code ?? a.id }));
        } else {
          add(a.id, issue('OVERLAP', 'error', { other: b.code ?? b.id, m2: Math.round(m2) }));
          add(b.id, issue('OVERLAP', 'error', { other: a.code ?? a.id, m2: Math.round(m2) }));
        }
      }
    }
  }

  // Dorf- statt Parzellenkoordinate: viele Bauern auf (fast) demselben Punkt oder Punkt auf Dorfzentrum
  const points = withGeom.filter((p) => p.geometry!.type === 'Point');
  for (const p of points) {
    const c = (p.geometry as { coordinates: Position }).coordinates;
    const near = points.filter((q) => q.id !== p.id && distanceM(c, (q.geometry as { coordinates: Position }).coordinates) < RULES.SHARED_POINT_M);
    const farmers = new Set([p.farmerId, ...near.map((q) => q.farmerId)].filter(Boolean));
    if (farmers.size >= RULES.SHARED_POINT_MIN_FARMERS) add(p.id, issue('VILLAGE_COORDINATE', 'error', { count: farmers.size }));
    for (const v of villages) {
      if (distanceM(c, [v.lon, v.lat]) < 150) add(p.id, issue('VILLAGE_COORDINATE', 'warning', { village: v.name }));
    }
  }
  return res;
}

function hasBlockingGeometryError(p: PlotInput): boolean {
  return validatePlot(p).some((i) => i.severity === 'error' && /^(GEOM_(MISSING|TYPE_NOT_ALLOWED|TOO_FEW_VERTICES|NOT_CLOSED|SELF_INTERSECTION)|COORD_OUT_OF_RANGE)$/.test(i.code));
}

/** Darf die Parzelle in eine DDS? Nur ohne Fehler. */
export function isDdsReady(issues: Issue[]): boolean {
  return !issues.some((i) => i.severity === 'error');
}
