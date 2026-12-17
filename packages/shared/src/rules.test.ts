import { describe, expect, it } from 'vitest';
import {
  validatePlot, validatePlotSet, isDdsReady, parseCoordinate, suspectDmsAsDecimal, smoothTrack, averageFixes,
  areaHa, circleForArea, buildEuGeoJson, checkEuGeoJson, toBase64Geojson, scopeTraffic, docTraffic, riskPicture,
  combine, TraceError, assessShipment, t, missingKeys, maxDecimalsInText, plausibleYield,
} from './index.js';
import type { Polygon, GpsFix } from './index.js';

// Ein ~1 ha Quadrat bei Villa Rica (Pasco), Kaffeeregion
const LON = -75.268412, LAT = -10.739125;
const d = 0.00045; // ~50 m
const square = (lon = LON, lat = LAT, s = d): Polygon => ({
  type: 'Polygon',
  coordinates: [[[lon, lat], [lon + s, lat + 0.0000011], [lon + s, lat + s], [lon + 0.0000013, lat + s], [lon, lat]]],
});
const codes = (i: { code: string }[]) => i.map((x) => x.code);

describe('Koordinaten lesen', () => {
  it('liest Dezimal, Komma, DMS und Hemisphäre', () => {
    expect(parseCoordinate('-12.045678', 'lat')).toBeCloseTo(-12.045678, 6);
    expect(parseCoordinate('-12,045678', 'lat')).toBeCloseTo(-12.045678, 6);
    expect(parseCoordinate('12°02\'44.4"S', 'lat')).toBeCloseTo(-12.0456667, 6);
    expect(parseCoordinate('75 16 6.3 W', 'lon')).toBeCloseTo(-75.2684167, 6);
    expect(parseCoordinate('S 12° 2.74\'', 'lat')).toBeCloseTo(-12.045667, 5);
    expect(parseCoordinate('abc', 'lat')).toBeNull();
    expect(parseCoordinate('95', 'lat')).toBeNull();
  });
  it('erkennt Grad-Minuten als Dezimalgrad', () => {
    const r = suspectDmsAsDecimal(-10.4430, '-10.4430');
    expect(r.likely).toBe(true);
    expect(r.alternative).toBeCloseTo(-(10 + 44 / 60 + 30 / 3600), 6);
    expect(suspectDmsAsDecimal(-10.739125, '-10.739125').likely).toBe(false); // 73 Minuten gibt es nicht
  });
  it('zählt Nachkommastellen über den Text', () => {
    expect(maxDecimalsInText('[-75.1, -10.123456]')).toBe(6);
  });
});

describe('Einzelparzelle', () => {
  it('gültiges Polygon ohne Fehler', () => {
    const issues = validatePlot({ geometry: square(), declaredAreaHa: 0.25, crop: 'coffee' });
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(isDdsReady(issues)).toBe(true);
  });
  it('fehlende Geometrie', () => expect(codes(validatePlot({}))).toContain('GEOM_MISSING'));
  it('LineString nicht erlaubt', () => {
    expect(codes(validatePlot({ geometry: { type: 'LineString', coordinates: [[LON, LAT], [LON + 0.001, LAT]] } }))).toContain('GEOM_TYPE_NOT_ALLOWED');
  });
  it('Punkt über 4 ha braucht Polygon', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 5 }))).toContain('GEOM_POLYGON_REQUIRED');
  });
  it('Punkt bis 4 ha ok', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 3.9 }))).not.toContain('GEOM_POLYGON_REQUIRED');
  });
  it('zu wenige Nachkommastellen', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [-75.2684, -10.7391] }, declaredAreaHa: 1 }))).toContain('COORD_PRECISION');
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 1, rawCoordinates: '-10.73,-75.26' }))).toContain('COORD_PRECISION');
  });
  it('vertauschte Achsen', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LAT, LON] }, declaredAreaHa: 1 }))).toContain('COORD_SWAPPED');
  });
  it('fehlendes Minus', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [75.268412, 10.739125] }, declaredAreaHa: 1 }))).toContain('COORD_SIGN_MISSING');
  });
  it('außerhalb Perus', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [13.404954, 52.520008] }, declaredAreaHa: 1 }))).toContain('COORD_OUTSIDE_PERU');
  });
  it('DMS als Dezimal (aus Text)', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [-75.1606, -10.443] }, declaredAreaHa: 1, rawCoordinates: '-10.4430;-75.1606' }))).toContain('COORD_DMS_AS_DECIMAL');
  });
  it('Selbstüberschneidung (Schleife)', () => {
    const bow: Polygon = { type: 'Polygon', coordinates: [[[LON, LAT], [LON + d, LAT + d], [LON + d, LAT], [LON, LAT + d], [LON, LAT]]] };
    expect(codes(validatePlot({ geometry: bow }))).toContain('GEOM_SELF_INTERSECTION');
  });
  it('nicht geschlossen und zu wenige Ecken', () => {
    expect(codes(validatePlot({ geometry: { type: 'Polygon', coordinates: [[[LON, LAT], [LON + d, LAT], [LON + d, LAT + d], [LON + 0.0001, LAT + 0.0002]]] } }))).toContain('GEOM_NOT_CLOSED');
    expect(codes(validatePlot({ geometry: { type: 'Polygon', coordinates: [[[LON, LAT], [LON + d, LAT], [LON, LAT]]] } }))).toContain('GEOM_TOO_FEW_VERTICES');
  });
  it('Löcher nicht erlaubt', () => {
    const sq = square();
    const hole = square(LON + d / 4, LAT + d / 4, d / 4).coordinates[0];
    expect(codes(validatePlot({ geometry: { type: 'Polygon', coordinates: [sq.coordinates[0], hole] } }))).toContain('GEOM_HOLES');
  });
  it('GPS-Spitze', () => {
    const ring = square().coordinates[0].slice(0, -1);
    ring.splice(2, 0, [LON + d * 7, LAT + d / 2 + 0.0000001]);
    ring.push(ring[0]);
    expect(codes(validatePlot({ geometry: { type: 'Polygon', coordinates: [ring] } }))).toContain('GEOM_SPIKE');
  });
  it('Fläche weicht ab', () => {
    const issues = validatePlot({ geometry: square(), declaredAreaHa: 2 });
    expect(issues.find((i) => i.code === 'AREA_MISMATCH')?.severity).toBe('error');
    expect(validatePlot({ geometry: square(), declaredAreaHa: 0.31 }).find((i) => i.code === 'AREA_MISMATCH')?.severity).toBe('warning');
  });
  it('unplausible Fläche', () => {
    expect(codes(validatePlot({ geometry: square(LON, LAT, 0.02) }))).toContain('AREA_IMPLAUSIBLE');
  });
  it('Ertrag pro ha', () => {
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 1, crop: 'coffee', expectedYieldKg: 5000 }))).toContain('YIELD_IMPLAUSIBLE');
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 1, crop: 'coffee', expectedYieldKg: 2500 }))).toContain('YIELD_HIGH');
    expect(codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 1, crop: 'cocoa', expectedYieldKg: 800 }))).not.toContain('YIELD_HIGH');
  });
  it('GPS-Genauigkeit und Pflanzjahr', () => {
    const c = codes(validatePlot({ geometry: { type: 'Point', coordinates: [LON, LAT] }, declaredAreaHa: 1, accuracyM: 30, plantingYear: 2022 }));
    expect(c).toContain('GPS_LOW_ACCURACY');
    expect(c).toContain('PLANTED_AFTER_CUTOFF');
  });
});

describe('Parzellenmenge', () => {
  it('Überlappung und Duplikat', () => {
    const res = validatePlotSet([
      { id: 'a', code: 'A', geometry: square() },
      { id: 'b', code: 'B', geometry: square(LON + d / 2, LAT) },
      { id: 'c', code: 'C', geometry: square(LON + 0.01, LAT) },
      { id: 'd', code: 'D', geometry: square(LON + 0.01, LAT) },
    ]);
    expect(codes(res.get('a') ?? [])).toContain('OVERLAP');
    expect(codes(res.get('b') ?? [])).toContain('OVERLAP');
    expect(codes(res.get('c') ?? [])).toContain('DUPLICATE');
  });
  it('Dorfkoordinate: viele Bauern am selben Punkt', () => {
    const plots = ['f1', 'f2', 'f3'].map((f, i) => ({ id: `p${i}`, farmerId: f, geometry: { type: 'Point' as const, coordinates: [LON + i * 0.00006, LAT] } }));
    const res = validatePlotSet(plots);
    expect(codes(res.get('p0') ?? [])).toContain('VILLAGE_COORDINATE');
  });
  it('Dorfzentrum', () => {
    const res = validatePlotSet([{ id: 'x', farmerId: 'f', geometry: { type: 'Point', coordinates: [LON, LAT] } }], [{ name: 'Villa Rica', lon: LON + 0.0005, lat: LAT }]);
    expect(codes(res.get('x') ?? [])).toContain('VILLAGE_COORDINATE');
  });
  it('identische Punkte sind Duplikate', () => {
    const res = validatePlotSet([
      { id: 'x', farmerId: 'f1', geometry: { type: 'Point', coordinates: [LON, LAT] } },
      { id: 'y', farmerId: 'f2', geometry: { type: 'Point', coordinates: [LON, LAT] } },
    ]);
    expect(codes(res.get('x') ?? [])).toContain('DUPLICATE');
  });
});

describe('GPS-Glättung', () => {
  const walk = (): GpsFix[] => {
    const out: GpsFix[] = [];
    const corners = square(LON, LAT, 0.0009).coordinates[0];
    let ts = 0;
    for (let k = 0; k < 4; k++) {
      const [a, b] = [corners[k], corners[k + 1]];
      for (let s = 0; s < 20; s++) {
        const f = s / 20;
        out.push({ lon: a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f, accuracy: 5, ts: (ts += 3000) });
      }
    }
    return out;
  };
  it('entfernt Ausreißer und schließt den Ring', () => {
    const fixes = walk();
    fixes.splice(10, 0, { lon: LON + 0.01, lat: LAT + 0.01, accuracy: 6, ts: fixes[9].ts + 1000 }); // Sprung ~1.5 km
    fixes.splice(30, 0, { lon: LON, lat: LAT, accuracy: 80, ts: fixes[29].ts + 500 }); // schlecht
    const r = smoothTrack(fixes);
    expect(r.dropped.accuracy).toBe(1);
    expect(r.dropped.speed + r.dropped.spike).toBeGreaterThanOrEqual(1);
    expect(r.ring[0]).toEqual(r.ring[r.ring.length - 1]);
    const poly: Polygon = { type: 'Polygon', coordinates: [r.ring] };
    expect(areaHa(poly)).toBeGreaterThan(0.85);
    expect(areaHa(poly)).toBeLessThan(1.05);
    expect(validatePlot({ geometry: poly }).filter((i) => i.severity === 'error')).toEqual([]);
  });
  it('mittelt Punkt-Fixes', () => {
    const r = averageFixes([{ lon: LON, lat: LAT, accuracy: 4, ts: 0 }, { lon: LON + 0.0001, lat: LAT, accuracy: 40, ts: 1 }]);
    expect(r!.lon).toBeCloseTo(LON, 6);
  });
  it('Kreis mit Fläche', () => {
    expect(areaHa(circleForArea(LON, LAT, 2, 64))).toBeCloseTo(2, 1);
  });
});

describe('EU-GeoJSON', () => {
  it('baut gültige FeatureCollection mit 6 Nachkommastellen', () => {
    const fc = buildEuGeoJson([
      { plotCode: 'P1', producerName: 'Productor 1', productionPlace: 'Villa Rica', areaHa: 1.23456, geometry: { type: 'Point', coordinates: [-75.26841234567, -10.7391254321] } },
      { plotCode: 'P2', producerName: 'Productor 2', productionPlace: 'Villa Rica', areaHa: 5, geometry: square() },
    ]);
    expect(checkEuGeoJson(fc)).toEqual([]);
    expect((fc.features[0].geometry as { coordinates: number[] }).coordinates).toEqual([-75.268412, -10.739125]);
    expect(fc.features[0].properties).toMatchObject({ ProducerCountry: 'PE', Area: 1.2346 });
    expect(JSON.parse(Buffer.from(toBase64Geojson(fc), 'base64').toString())).toEqual(fc);
  });
  it('meldet Punkt > 4 ha', () => {
    const fc = buildEuGeoJson([{ plotCode: 'X', producerName: 'p', productionPlace: 'x', areaHa: 6, geometry: { type: 'Point', coordinates: [LON, LAT] } }]);
    expect(checkEuGeoJson(fc).join()).toMatch(/> 4 ha/);
  });
  it('anonymisiert Erzeugernamen', () => {
    const fc = buildEuGeoJson([{ plotCode: 'X', producerName: 'Juan', productionPlace: 'x', areaHa: 1, geometry: { type: 'Point', coordinates: [LON, LAT] } }], { anonymizeProducer: true });
    expect(fc.features[0].properties!.ProducerName).toBe('X');
  });
});

describe('Legalität', () => {
  const now = new Date('2026-12-16');
  it('Ampel eines Dokuments', () => {
    expect(docTraffic(undefined, now)).toBe('red');
    expect(docTraffic({ requirementCode: 'X', status: 'verified' }, now)).toBe('green');
    expect(docTraffic({ requirementCode: 'X', status: 'uploaded' }, now)).toBe('yellow');
    expect(docTraffic({ requirementCode: 'X', status: 'verified', expiresAt: '2027-01-10' }, now)).toBe('yellow');
    expect(docTraffic({ requirementCode: 'X', status: 'verified', expiresAt: '2026-12-01' }, now)).toBe('red');
  });
  it('eine Tenencia-Option genügt', () => {
    const plot = scopeTraffic('plot', [
      { requirementCode: 'CONSTANCIA_POSESION', status: 'verified', expiresAt: '2028-01-01' },
      { requirementCode: 'GEOSERFOR_ZONIFICACION', status: 'verified' },
      { requirementCode: 'SERNANP_ANP', status: 'verified' },
    ], undefined, now);
    expect(plot.overall).toBe('green');
    const missing = scopeTraffic('plot', [{ requirementCode: 'GEOSERFOR_ZONIFICACION', status: 'verified' }, { requirementCode: 'SERNANP_ANP', status: 'verified' }], undefined, now);
    expect(missing.overall).toBe('red');
  });
  it('Risikobild', () => {
    expect(riskPicture(['green', 'green', 'yellow', 'red'])).toMatchObject({ green: 2, yellow: 1, red: 1, total: 4, score: 63 });
  });
});

describe('Rückverfolgbarkeit', () => {
  const r1 = { id: 'r1', kind: 'reception' as const, weightKg: 100, plotIds: ['p1', 'p2'] };
  const r2 = { id: 'r2', kind: 'reception' as const, weightKg: 50, plotIds: ['p3'] };
  it('vereinigt Parzellenmengen', () => {
    const res = combine([{ unit: r1, kgUsed: 100 }, { unit: r2, kgUsed: 30 }], new Map(), 26);
    expect(res.plotIds).toEqual(['p1', 'p2', 'p3']);
    expect(res.yieldPct).toBeCloseTo(20, 1);
    expect(plausibleYield('cherry_to_parchment', res.yieldPct)).toBe(true);
  });
  it('verbietet unbekannte Herkunft, Überziehen und Massenzuwachs', () => {
    expect(() => combine([{ unit: { ...r1, plotIds: [] }, kgUsed: 1 }], new Map(), 1)).toThrow(TraceError);
    expect(() => combine([{ unit: r1, kgUsed: 80 }], new Map([['r1', 50]]), 10)).toThrow(/r1/);
    expect(() => combine([{ unit: r1, kgUsed: 10 }], new Map(), 20)).toThrow(/output/);
  });
});

describe('Risikobewertung Art. 10', () => {
  const ok = { plotCode: 'A', ruleErrors: 0, deforestation: 'no_deforestation' as const, deforestationApprovedAfterReview: false, legality: 'green' as const, protectedAreaOverlap: false, indigenousTerritoryOverlap: false };
  it('vernachlässigbar, wenn alles grün', () => {
    expect(assessShipment([ok], { supplyChainSteps: 3, mixingWithUnknown: false }).conclusion).toBe('negligible');
  });
  it('nicht vernachlässigbar bei Befund, Freigabe nach Review hebt auf', () => {
    const r = assessShipment([ok, { ...ok, plotCode: 'B', deforestation: 'review' }], { supplyChainSteps: 3, mixingWithUnknown: false });
    expect(r.conclusion).toBe('not_negligible');
    expect(r.blockingPlots).toEqual(['B']);
    const r2 = assessShipment([ok, { ...ok, plotCode: 'B', deforestation: 'review', deforestationApprovedAfterReview: true }], { supplyChainSteps: 3, mixingWithUnknown: false });
    expect(r2.conclusion).toBe('negligible');
  });
});

describe('i18n', () => {
  it('übersetzt mit Parametern und Rückfall', () => {
    expect(t('es', 'rule.OVERLAP', { m2: 120, other: 'P2' })).toBe('Se superpone 120 m² con la parcela P2.');
    expect(t('qu', 'status.review')).toBe('Revisar');
    expect(t('de', 'nope')).toBe('nope');
  });
  it('en und de vollständig', () => {
    expect(missingKeys('en')).toEqual([]);
    expect(missingKeys('de')).toEqual([]);
  });
});

describe('Legalität nach Documento orientador', async () => {
  const { scopeTraffic, applies, PERU_LEGAL_CATALOG } = await import('./legality.js');
  const req = (c: string) => PERU_LEGAL_CATALOG.find((r) => r.code === c)!;
  it('Wasserlizenz nur bei Bewässerung, Acuerdo nur im Schutzgebiet, IGA ab 10 ha', () => {
    expect(applies(req('LICENCIA_USO_AGUA'), { irrigated: false })).toBe(false);
    expect(applies(req('LICENCIA_USO_AGUA'), { irrigated: true })).toBe(true);
    expect(applies(req('ACUERDO_CONSERVACION_ANP'), {})).toBe(false);
    expect(applies(req('IGA_FICHA_TECNICA'), { areaHa: 8 })).toBe(false);
    expect(applies(req('IGA_FICHA_TECNICA'), { areaHa: 12 })).toBe(true);
    expect(applies(req('IGA_DIA_EIA'), { areaHa: 12 })).toBe(false);
  });
  it('nicht zutreffende Pflichtpunkte sind grau und machen die Ampel nicht rot', () => {
    const docs = [{ requirementCode: 'TITULO_PROPIEDAD', status: 'verified' as const }, { requirementCode: 'SERNANP_ANP', status: 'verified' as const }, { requirementCode: 'GEOSERFOR_ZONIFICACION', status: 'verified' as const }];
    const dry = scopeTraffic('plot', docs, PERU_LEGAL_CATALOG, new Date(), { irrigated: false, areaHa: 2 });
    expect(dry.overall).toBe('green');
    expect(dry.items.find((i) => i.code === 'LICENCIA_USO_AGUA')!.traffic).toBe('grey');
    const wet = scopeTraffic('plot', docs, PERU_LEGAL_CATALOG, new Date(), { irrigated: true, areaHa: 2 });
    expect(wet.overall).toBe('red');
  });
  it('Arbeiterliste und Versicherung nur, wenn der Bauer Arbeitskräfte beschäftigt', () => {
    expect(applies(req('REGISTRO_TRABAJADORES'), { hiresWorkers: false })).toBe(false);
    expect(applies(req('SEGURO_TRABAJADORES'), { hiresWorkers: true })).toBe(true);
  });
});
