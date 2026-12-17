// Import von Parzellendaten aus GeoJSON, KML, Shapefile (ZIP), Excel/CSV-Vorlage, KoboCollect/ODK,
// Dimitra-Exporten und PPA-Daten, die ein Bauer mitbringt. Alles wird in ein gemeinsames Format überführt
// und vor dem Speichern mit denselben Prüfregeln wie im Feld geprüft.
import ExcelJS from 'exceljs';
import shp from 'shpjs';
import { kml as kmlToGeoJson } from '@tmcw/togeojson';
import { DOMParser } from '@xmldom/xmldom';
import { parseCoordinate, validatePlot, type Geometry, type Issue } from '@chacra/shared';
import type { Feature, FeatureCollection } from 'geojson';

export type ImportProfile = 'auto' | 'template' | 'kobo' | 'dimitra' | 'ppa' | 'geo';

export interface ImportRecord {
  row: number;
  farmer: { code?: string; first_name?: string; last_name?: string; dni?: string; phone?: string; village?: string; ppa_code?: string };
  plot: { code?: string; crop?: 'coffee' | 'cocoa'; declared_area_ha?: number | null; geometry?: Geometry | null; raw_coordinates?: string | null; planting_year?: number | null; expected_yield_kg?: number | null; accuracy_m?: number | null; geom_source: string };
  issues: Issue[];
  warnings: string[];
}

// Spaltennamen-Synonyme (kleingeschrieben, ohne Akzente/Leerzeichen)
const SYN: Record<string, string[]> = {
  farmer_code: ['codigo_productor', 'codproductor', 'id_productor', 'productor_id', 'farmer_id', 'farmerid', 'farmer_code', 'member_id', 'codigo_socio', 'socio'],
  farmer_name: ['nombre_completo', 'productor', 'farmer_name', 'farmername', 'name', 'nombre_productor', 'producer_name', 'producername'],
  first_name: ['nombres', 'nombre', 'first_name', 'firstname'],
  last_name: ['apellidos', 'apellido', 'last_name', 'lastname', 'surname'],
  dni: ['dni', 'documento', 'numero_documento', 'id_number', 'national_id', 'doc_identidad'],
  phone: ['telefono', 'celular', 'phone', 'phone_number', 'movil'],
  village: ['caserio', 'comunidad', 'sector', 'village', 'localidad', 'centro_poblado'],
  plot_code: ['codigo_parcela', 'parcela', 'id_parcela', 'plot_id', 'farm_id', 'farmid', 'plot_code', 'farm_code', 'codigo_predio', 'predio'],
  crop: ['cultivo', 'crop', 'commodity', 'producto'],
  area: ['area_ha', 'area', 'hectareas', 'ha', 'superficie_ha', 'farm_size', 'farm_size_ha', 'farmsize', 'size_ha', 'area_declarada'],
  lat: ['latitud', 'lat', 'latitude', 'y', '_gps_latitude', 'gps_latitude'],
  lon: ['longitud', 'lon', 'lng', 'long', 'longitude', 'x', '_gps_longitude', 'gps_longitude'],
  accuracy: ['precision', 'accuracy', '_gps_precision', 'gps_precision', 'gps_accuracy'],
  geometry: ['geometria', 'geometry', 'polygon', 'poligono', 'wkt', 'geojson', 'coordinates', 'coordenadas', 'farm_polygon', 'geoshape', 'limite', 'perimetro'],
  geopoint: ['geopoint', 'gps', 'ubicacion', 'punto', 'location'],
  planting_year: ['anio_siembra', 'ano_siembra', 'planting_year', 'year_planted', 'anio_plantacion'],
  yield: ['produccion_kg_anual', 'produccion', 'produccion_kg', 'expected_yield', 'yield_kg', 'estimated_yield'],
  ppa_code: ['codigo_ppa', 'ppa', 'padron', 'cod_padron', 'nro_padron'],
};

function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[\s\-/.()]+/g, '_').replace(/^_+|_+$/g, '').replace(/^.*\//, '');
}

function pick(row: Record<string, string>, key: keyof typeof SYN): string | undefined {
  for (const k of Object.keys(row)) {
    const n = norm(k).split('_').slice(-3).join('_');
    const full = norm(k);
    if (SYN[key].includes(full) || SYN[key].includes(n) || SYN[key].some((s) => full.endsWith('_' + s))) {
      const v = row[k];
      if (v != null && String(v).trim() !== '') return String(v).trim();
    }
  }
  return undefined;
}

function num(v: string | undefined): number | null {
  if (v == null) return null;
  const n = Number(String(v).replace(',', '.').replace(/[^\d.\-eE]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function cropOf(v: string | undefined): 'coffee' | 'cocoa' {
  return v && /cac[ao]o|cocoa/i.test(v) ? 'cocoa' : 'coffee';
}

/** ODK/Kobo: "lat lon alt acc;lat lon alt acc;..." */
export function parseOdkGeo(s: string): { geometry: Geometry; accuracy: number | null } | null {
  const pts = s.split(';').map((p) => p.trim().split(/\s+/).map(Number)).filter((p) => p.length >= 2 && p.every(Number.isFinite));
  if (!pts.length) return null;
  const acc = pts.map((p) => p[3]).filter((x) => Number.isFinite(x));
  const accuracy = acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : null;
  if (pts.length === 1) return { geometry: { type: 'Point', coordinates: [pts[0][1], pts[0][0]] }, accuracy };
  const ring = pts.map((p) => [p[1], p[0]]);
  const f = ring[0], l = ring[ring.length - 1];
  if (f[0] !== l[0] || f[1] !== l[1]) ring.push([...f]);
  return { geometry: { type: 'Polygon', coordinates: [ring] }, accuracy };
}

/** WKT POINT/POLYGON/MULTIPOLYGON (einfach, ohne Z) */
export function parseWkt(s: string): Geometry | null {
  const t = s.trim().toUpperCase();
  const nums = (x: string) => x.trim().split(',').map((p) => p.trim().split(/\s+/).slice(0, 2).map(Number));
  let m = t.match(/^POINT\s*Z?\s*\(\s*([^)]+)\)$/);
  if (m) { const [c] = nums(m[1]); return { type: 'Point', coordinates: c }; }
  m = t.match(/^POLYGON\s*Z?\s*\(\((.+)\)\)$/);
  if (m) return { type: 'Polygon', coordinates: m[1].split(/\)\s*,\s*\(/).map(nums) };
  m = t.match(/^MULTIPOLYGON\s*Z?\s*\(\(\((.+)\)\)\)$/);
  if (m) return { type: 'MultiPolygon', coordinates: m[1].split(/\)\)\s*,\s*\(\(/).map((poly) => poly.split(/\)\s*,\s*\(/).map(nums)) };
  return null;
}

function geometryFromCell(v: string): { geometry: Geometry; accuracy: number | null } | null {
  const s = v.trim();
  if (s.startsWith('{')) {
    try {
      const g = JSON.parse(s);
      return { geometry: g.type === 'Feature' ? g.geometry : g, accuracy: null };
    } catch { return null; }
  }
  if (/^(POINT|POLYGON|MULTIPOLYGON)/i.test(s)) { const g = parseWkt(s); return g ? { geometry: g, accuracy: null } : null; }
  if (/^\[\[/.test(s)) { try { return { geometry: { type: 'Polygon', coordinates: JSON.parse(s.startsWith('[[[') ? s : `[${s}]`) }, accuracy: null }; } catch { return null; } }
  return parseOdkGeo(s);
}

function splitName(full?: string): { first?: string; last?: string } {
  if (!full) return {};
  const parts = full.trim().split(/\s+/);
  if (parts.length === 1) return { first: parts[0], last: '' };
  // Spanische Namen: meist zwei Nachnamen am Ende
  const lastCount = parts.length >= 4 ? 2 : 1;
  return { first: parts.slice(0, parts.length - lastCount).join(' '), last: parts.slice(-lastCount).join(' ') };
}

export function recordFromRow(row: Record<string, string>, i: number, profile: ImportProfile): ImportRecord {
  const warnings: string[] = [];
  const name = splitName(pick(row, 'farmer_name'));
  let geometry: Geometry | null = null;
  let accuracy = num(pick(row, 'accuracy'));
  let raw: string | null = null;
  const gcell = pick(row, 'geometry');
  if (gcell) {
    const g = geometryFromCell(gcell);
    if (g) { geometry = g.geometry; accuracy = accuracy ?? g.accuracy; raw = gcell.length < 20000 ? gcell : null; }
    else warnings.push('geometry_unreadable');
  }
  if (!geometry) {
    const gp = pick(row, 'geopoint');
    if (gp) { const g = parseOdkGeo(gp); if (g) { geometry = g.geometry; accuracy = accuracy ?? g.accuracy; raw = gp; } }
  }
  if (!geometry) {
    const latT = pick(row, 'lat'), lonT = pick(row, 'lon');
    if (latT && lonT) {
      const lat = parseCoordinate(latT, 'lat'), lon = parseCoordinate(lonT, 'lon');
      if (lat != null && lon != null) { geometry = { type: 'Point', coordinates: [lon, lat] }; raw = `${latT};${lonT}`; }
      else warnings.push('coordinates_unreadable');
    }
  }
  const source = profile === 'kobo' ? 'kobo' : profile === 'dimitra' ? 'dimitra' : profile === 'ppa' ? 'ppa' : 'import';
  const plot: ImportRecord['plot'] = {
    code: pick(row, 'plot_code'), crop: cropOf(pick(row, 'crop')), declared_area_ha: num(pick(row, 'area')),
    geometry, raw_coordinates: raw, planting_year: num(pick(row, 'planting_year')), expected_yield_kg: num(pick(row, 'yield')),
    accuracy_m: accuracy, geom_source: source,
  };
  const farmer = {
    code: pick(row, 'farmer_code'), first_name: pick(row, 'first_name') ?? name.first, last_name: pick(row, 'last_name') ?? name.last,
    dni: pick(row, 'dni'), phone: pick(row, 'phone'), village: pick(row, 'village'), ppa_code: pick(row, 'ppa_code'),
  };
  if (!farmer.code && !farmer.dni) warnings.push('farmer_identifier_missing');
  const issues = validatePlot({ geometry, declaredAreaHa: plot.declared_area_ha, rawCoordinates: raw, crop: plot.crop, expectedYieldKg: plot.expected_yield_kg, plantingYear: plot.planting_year, accuracyM: accuracy });
  return { row: i + 1, farmer, plot, issues, warnings };
}

function featuresToRecords(fc: FeatureCollection, profile: ImportProfile): ImportRecord[] {
  return fc.features.filter((f: Feature) => f.geometry).map((f, i) => {
    const props = Object.fromEntries(Object.entries(f.properties ?? {}).map(([k, v]) => [k, v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)]));
    const r = recordFromRow(props, i, profile);
    const g = f.geometry as Geometry;
    // 3D-Koordinaten entfernen (KML liefert oft Höhe)
    const strip = (c: unknown): unknown => (Array.isArray(c) && typeof c[0] === 'number' ? (c as number[]).slice(0, 2) : (c as unknown[]).map(strip));
    r.plot.geometry = g.type === 'GeometryCollection' ? g : ({ ...g, coordinates: strip((g as { coordinates: unknown }).coordinates) } as Geometry);
    r.plot.raw_coordinates = null;
    r.issues = validatePlot({ geometry: r.plot.geometry, declaredAreaHa: r.plot.declared_area_ha, crop: r.plot.crop, expectedYieldKg: r.plot.expected_yield_kg, plantingYear: r.plot.planting_year });
    return r;
  });
}

export function parseCsv(text: string): Record<string, string>[] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/)[0] ?? '';
  const sep = [';', ',', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let cur: string[] = [], field = '', q = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (q) {
      if (ch === '"' && clean[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') q = false; else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { cur.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && clean[i + 1] === '\n') i++; cur.push(field); rows.push(cur); cur = []; field = ''; }
    else field += ch;
  }
  if (field || cur.length) { cur.push(field); rows.push(cur); }
  const [header, ...data] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!header) return [];
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

async function parseXlsx(buf: Buffer): Promise<Record<string, string>[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const header: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, col) => { header[col] = String(c.text ?? '').trim(); });
  const out: Record<string, string>[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const rec: Record<string, string> = {};
    row.eachCell({ includeEmpty: true }, (c, col) => { if (header[col]) rec[header[col]] = String(c.text ?? '').trim(); });
    if (Object.values(rec).some((v) => v)) out.push(rec);
  });
  return out;
}

export async function parseImport(filename: string, buf: Buffer, profile: ImportProfile = 'auto'): Promise<ImportRecord[]> {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (ext === 'geojson' || ext === 'json') {
    const j = JSON.parse(buf.toString('utf8'));
    const fc: FeatureCollection = j.type === 'FeatureCollection' ? j : j.type === 'Feature' ? { type: 'FeatureCollection', features: [j] } : { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: j }] };
    return featuresToRecords(fc, profile === 'auto' ? 'geo' : profile);
  }
  if (ext === 'kml') {
    const dom = new DOMParser().parseFromString(buf.toString('utf8'), 'text/xml');
    const fc = kmlToGeoJson(dom as unknown as Document) as FeatureCollection;
    return featuresToRecords(fc, profile === 'auto' ? 'geo' : profile);
  }
  if (ext === 'zip') {
    const res = await shp(buf as unknown as ArrayBuffer);
    const list = Array.isArray(res) ? res : [res];
    return list.flatMap((fc) => featuresToRecords(fc as FeatureCollection, profile === 'auto' ? 'geo' : profile));
  }
  const rows = ext === 'xlsx' ? await parseXlsx(buf) : parseCsv(buf.toString('utf8'));
  const detected: ImportProfile = profile !== 'auto' ? profile
    : rows[0] && Object.keys(rows[0]).some((k) => /^_?(uuid|submission_time|_id)$|^meta\/|instanceID/i.test(k)) ? 'kobo'
      : rows[0] && Object.keys(rows[0]).some((k) => /farm\s?size|farmer\s?name|farm\s?id/i.test(k)) ? 'dimitra'
        : rows[0] && Object.keys(rows[0]).some((k) => /padron|ppa/i.test(k)) ? 'ppa' : 'template';
  return rows.map((r, i) => recordFromRow(r, i, detected));
}

/** Leere Vorlage als CSV (Spanisch, Trennzeichen ;) */
export const TEMPLATE_CSV = '\uFEFFcodigo_productor;nombres;apellidos;dni;telefono;caserio;codigo_parcela;cultivo;area_ha;latitud;longitud;geometria_wkt;anio_siembra;produccion_kg_anual;codigo_ppa\n' +
  'P-001;Juana;Quispe Rojas;;;San Juan;P-001-A;cafe;1,8;-10.739125;-75.268412;;2012;1200;\n';
