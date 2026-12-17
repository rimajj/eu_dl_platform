// Geometrie-Hilfen: Koordinaten lesen, Nachkommastellen, Fläche, GPS-Glättung.
import turfArea from '@turf/area';
import turfDistance from '@turf/distance';
import { point, polygon } from '@turf/helpers';
import type { Geometry, Position, GpsFix, Polygon } from './types.js';

/** Grober Rahmen Perus (mit ~20 km Puffer). */
export const PERU_BBOX = { minLon: -81.6, minLat: -18.6, maxLon: -68.4, maxLat: 0.3 };

export function inPeru(lon: number, lat: number): boolean {
  return lon >= PERU_BBOX.minLon && lon <= PERU_BBOX.maxLon && lat >= PERU_BBOX.minLat && lat <= PERU_BBOX.maxLat;
}

/** Anzahl Nachkommastellen in einer Zahl als Text. "-12.1000" → 4. */
export function decimalsOf(text: string | number): number {
  const s = String(text).trim();
  if (/e/i.test(s)) return 0;
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

/**
 * Präzision eines Koordinatentextes. Wir nehmen das Maximum der Nachkommastellen,
 * weil JSON nachgestellte Nullen entfernt (Idee aus Chacra Clara, MIT).
 */
export function maxDecimalsInText(text: string): number {
  const nums = text.match(/-?\d+(?:\.\d+)?/g) ?? [];
  return nums.reduce((m, n) => Math.max(m, decimalsOf(n)), 0);
}

export function maxDecimalsInGeometry(g: Geometry): number {
  return maxDecimalsInText(JSON.stringify((g as { coordinates?: unknown }).coordinates ?? []));
}

/**
 * Liest eine Koordinate in vielen Schreibweisen:
 *  "-12.045678", "12°02'44.4\"S", "12 2 44.4 S", "S 12° 2.74'", "-12,045678".
 * Gibt Dezimalgrad zurück oder null.
 */
export function parseCoordinate(input: string | number, axis: 'lat' | 'lon'): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  let s = input.trim().toUpperCase().replace(/,(?=\d)/g, '.');
  if (!s) return null;
  let sign = 1;
  if (/[SW]/.test(s)) sign = -1;
  if (/^-/.test(s)) sign = -1;
  s = s.replace(/[NSEWO]/g, ' ').replace(/^[-+]/, '');
  const parts = s.split(/[°º'’′"”″\s]+/).filter(Boolean).map(Number);
  if (parts.length === 0 || parts.some((p) => !Number.isFinite(p))) return null;
  let value: number;
  if (parts.length === 1) value = parts[0];
  else if (parts.length === 2) value = parts[0] + parts[1] / 60;
  else value = parts[0] + parts[1] / 60 + parts[2] / 3600;
  // Westlänge ist in Peru immer negativ; ein vergessenes Minus wird erkannt, nicht still korrigiert.
  const v = sign * value;
  const lim = axis === 'lat' ? 90 : 180;
  if (Math.abs(v) > lim) return null;
  return v;
}

/**
 * Erkennt Grad-Minuten(-Sekunden), die fälschlich als Dezimalgrad gelesen wurden.
 * Beispiel: 12°30'15" als "12.3015" → eigentlich 12.504167.
 * Gibt die vermutlich richtige Lesart zurück, wenn das Muster plausibel ist.
 */
export function suspectDmsAsDecimal(value: number, rawText?: string): { likely: boolean; alternative: number } {
  const txt = rawText ?? String(value);
  const m = txt.replace('-', '').match(/^(\d{1,3})\.(\d{2})(\d{2})?(\d*)$/);
  const abs = Math.abs(value);
  const sign = value < 0 ? -1 : 1;
  if (!m) return { likely: false, alternative: value };
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  const rest = m[4] ?? '';
  if (mm >= 60 || ss >= 60) return { likely: false, alternative: value };
  const alternative = sign * (Math.floor(abs) + mm / 60 + (ss + (rest ? Number('0.' + rest) : 0)) / 3600);
  // Nur verdächtig, wenn es sehr wenige "echte" Dezimalstellen gibt (DMS-Notation hat höchstens 4 + Sekundenbruch)
  const decimals = decimalsOf(txt);
  const likely = decimals <= 6 && Math.abs(alternative - value) > 0.001;
  return { likely, alternative };
}

/** Fläche in Hektar (geodätisch). */
export function areaHa(g: Geometry): number {
  if (g.type === 'Point' || g.type === 'MultiPoint') return 0;
  return turfArea(g as Polygon) / 10_000;
}

/** Abstand in Metern. */
export function distanceM(a: Position, b: Position): number {
  return turfDistance(point(a), point(b), { units: kilometersUnit }) * 1000;
}
const kilometersUnit = 'kilometers' as const;

/** Rundet alle Koordinaten auf n Nachkommastellen (EU: 6 genügen, mehr wird gekürzt). */
export function roundGeometry<G extends Geometry>(g: G, n = 6): G {
  const f = 10 ** n;
  const r = (c: unknown): unknown =>
    Array.isArray(c) && typeof c[0] === 'number' ? c.map((v: number) => Math.round(v * f) / f) : (c as unknown[]).map(r);
  if (g.type === 'GeometryCollection') return { ...g, geometries: g.geometries.map((x) => roundGeometry(x, n)) };
  return { ...g, coordinates: r((g as { coordinates: unknown }).coordinates) } as G;
}

/** Kreis-Polygon um einen Punkt mit gegebener Fläche (für Analyse von Punkt-Parzellen). */
export function circleForArea(lon: number, lat: number, areaHectares: number, steps = 32): Polygon {
  const r = Math.sqrt((areaHectares * 10_000) / Math.PI);
  const dLat = r / 110_574;
  const dLon = r / (111_320 * Math.cos((lat * Math.PI) / 180));
  const ring: Position[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  ring.push(ring[0]);
  return polygon([ring]).geometry;
}

export interface SmoothOptions {
  /** Fixes mit schlechterer Genauigkeit werden verworfen */
  maxAccuracyM?: number;
  /** Maximale plausible Gehgeschwindigkeit (m/s) */
  maxSpeedMs?: number;
  /** Mindestabstand zwischen Stützpunkten (m) */
  minSpacingM?: number;
}

export interface SmoothResult {
  ring: Position[];
  kept: number;
  dropped: { accuracy: number; speed: number; spike: number };
  meanAccuracyM: number;
}

/**
 * Glättet eine beim Ablaufen aufgezeichnete Spur zu einem Polygonring.
 * Schritte: Genauigkeitsfilter → Geschwindigkeits-Ausreißer → Spitzen (Hin-und-zurück-Sprünge)
 * → gleitender Median über 3 Punkte → Mindestabstand → Ring schließen.
 */
export function smoothTrack(fixes: GpsFix[], opts: SmoothOptions = {}): SmoothResult {
  const maxAcc = opts.maxAccuracyM ?? 20;
  const maxSpeed = opts.maxSpeedMs ?? 3;
  const minSpacing = opts.minSpacingM ?? 3;
  const dropped = { accuracy: 0, speed: 0, spike: 0 };

  let pts = fixes.filter((f) => {
    if (f.accuracy > maxAcc) { dropped.accuracy++; return false; }
    return true;
  });

  const bySpeed: GpsFix[] = [];
  for (const f of pts) {
    const prev = bySpeed[bySpeed.length - 1];
    if (prev) {
      const dt = Math.max((f.ts - prev.ts) / 1000, 0.5);
      const d = distanceM([prev.lon, prev.lat], [f.lon, f.lat]);
      // Toleranz: Genauigkeit beider Fixes
      if ((d - prev.accuracy - f.accuracy) / dt > maxSpeed) { dropped.speed++; continue; }
    }
    bySpeed.push(f);
  }
  pts = bySpeed;

  // Spitzen: Punkt B, bei dem A→B und B→C lang sind, A→C aber kurz
  const noSpikes: GpsFix[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    if (a && c) {
      const ab = distanceM([a.lon, a.lat], [b.lon, b.lat]);
      const bc = distanceM([b.lon, b.lat], [c.lon, c.lat]);
      const ac = distanceM([a.lon, a.lat], [c.lon, c.lat]);
      if (ab > 15 && bc > 15 && ac < 0.3 * Math.min(ab, bc)) { dropped.spike++; continue; }
    }
    noSpikes.push(b);
  }
  pts = noSpikes;

  const med = (x: number, y: number, z: number) => [x, y, z].sort((p, q) => p - q)[1];
  const smoothed: Position[] = pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return [p.lon, p.lat];
    return [med(pts[i - 1].lon, p.lon, pts[i + 1].lon), med(pts[i - 1].lat, p.lat, pts[i + 1].lat)];
  });

  const spaced: Position[] = [];
  for (const p of smoothed) {
    const last = spaced[spaced.length - 1];
    if (!last || distanceM(last, p) >= minSpacing) spaced.push(p);
  }
  if (spaced.length >= 3) {
    const first = spaced[0], last = spaced[spaced.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) spaced.push([...first]);
  }
  const meanAccuracyM = pts.length ? pts.reduce((s, p) => s + p.accuracy, 0) / pts.length : NaN;
  return { ring: spaced, kept: pts.length, dropped, meanAccuracyM };
}

/** Mittelt mehrere Fixes für einen genaueren Punkt (gewichtet nach 1/Genauigkeit²). */
export function averageFixes(fixes: GpsFix[], maxAccuracyM = 30): { lon: number; lat: number; accuracy: number } | null {
  const good = fixes.filter((f) => f.accuracy <= maxAccuracyM);
  if (!good.length) return null;
  let sw = 0, sx = 0, sy = 0;
  for (const f of good) { const w = 1 / Math.max(f.accuracy, 1) ** 2; sw += w; sx += f.lon * w; sy += f.lat * w; }
  return { lon: sx / sw, lat: sy / sw, accuracy: Math.sqrt(1 / sw) };
}
