// Hilfsfunktionen für lokal gespeicherte Datensätze
import { validatePlot, type Issue, type Geometry } from '@chacra/shared';
import { api } from './api';
import { db, getMeta, setMeta, type Row } from './db';

export function plotIssues(p: Row): Issue[] {
  return validatePlot({
    id: p.id, code: p.code as string, crop: (p.crop as 'coffee' | 'cocoa') ?? 'coffee',
    declaredAreaHa: (p.declared_area_ha as number | null) ?? null, geometry: (p.geometry as Geometry | null) ?? null,
    rawCoordinates: (p.raw_coordinates as string | null) ?? null, accuracyM: (p.accuracy_m as number | null) ?? null,
    expectedYieldKg: (p.expected_yield_kg as number | null) ?? null, plantingYear: (p.planting_year as number | null) ?? null,
  });
}

export interface Village { id: string; name: string; district?: string; lon?: number; lat?: number }

/** Dörfer: online laden und für offline merken */
export async function villages(): Promise<Village[]> {
  if (navigator.onLine) {
    try { const v = await api<Village[]>('/villages'); await setMeta('villages', v); return v; } catch { /* offline weiter */ }
  }
  return getMeta<Village[]>('villages', []);
}

export function farmerName(f?: Row | null) { return f ? `${f.first_name ?? ''} ${f.last_name ?? ''}`.trim() : '—'; }

export async function nextPlotCode(farmerCode: string) {
  const f = await db.farmers.where('code').equals(farmerCode).first();
  const n = f ? await db.plots.where('farmer_id').equals(f.id).count() : 0;
  return `${farmerCode}-P${n + 1}`;
}
