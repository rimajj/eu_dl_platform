// Berechnet die Prüfregeln für Parzellen und ihre Nachbarn (Überlappung, Duplikate, Dorfkoordinaten)
// und speichert sie in plot_issues. Gleiche Regeln wie offline im Handy (@chacra/shared).
import { isDdsReady, validatePlot, validatePlotSet, type Issue, type PlotForSet } from '@chacra/shared';
import type { Tx } from '../db.js';

const PLOT_SQL = `SELECT p.id, p.org_id, p.code, p.farmer_id, p.crop, p.declared_area_ha, ST_AsGeoJSON(p.geom, 9)::json AS geometry,
  p.raw_coordinates, p.accuracy_m, p.expected_yield_kg, p.planting_year, p.version FROM plots p`;

function toInput(r: Record<string, any>): PlotForSet {
  return {
    id: r.id, code: r.code, farmerId: r.farmer_id, crop: r.crop, declaredAreaHa: r.declared_area_ha, geometry: r.geometry,
    rawCoordinates: r.raw_coordinates, accuracyM: r.accuracy_m, expectedYieldKg: r.expected_yield_kg, plantingYear: r.planting_year,
  };
}

export async function revalidatePlots(t: Tx, plotIds: string[]): Promise<Map<string, Issue[]>> {
  if (!plotIds.length) return new Map();
  // Betroffene Parzellen + Nachbarn im Umkreis von 200 m (gleiche Organisation)
  const rows = (await t.query(`${PLOT_SQL}
    WHERE p.deleted_at IS NULL AND (p.id = ANY($1) OR EXISTS (
      SELECT 1 FROM plots q WHERE q.id = ANY($1) AND q.org_id = p.org_id AND q.geom IS NOT NULL AND p.geom IS NOT NULL
        AND ST_DWithin(q.geom::geography, p.geom::geography, 200)))`, [plotIds])).rows;
  if (!rows.length) return new Map();
  const villages = (await t.query(`SELECT name, ST_X(geom) lon, ST_Y(geom) lat FROM villages WHERE org_id = ANY($1) AND geom IS NOT NULL`, [[...new Set(rows.map((r) => r.org_id))]])).rows;
  const inputs = rows.map(toInput);
  const setIssues = validatePlotSet(inputs, villages);
  const result = new Map<string, Issue[]>();
  for (const r of rows) {
    const issues = [...validatePlot(toInput(r)), ...(setIssues.get(r.id) ?? [])];
    // gleiche Meldung nicht doppelt
    const uniq = issues.filter((i, k) => issues.findIndex((j) => j.code === i.code && JSON.stringify(j.params) === JSON.stringify(i.params)) === k);
    result.set(r.id, uniq);
    await t.query(`INSERT INTO plot_issues (plot_id, org_id, plot_version, issues, dds_ready, computed_at) VALUES ($1,$2,$3,$4,$5, now())
      ON CONFLICT (plot_id) DO UPDATE SET plot_version = EXCLUDED.plot_version, issues = EXCLUDED.issues, dds_ready = EXCLUDED.dds_ready, computed_at = now()`,
      [r.id, r.org_id, r.version, JSON.stringify(uniq), isDdsReady(uniq)]);
  }
  return result;
}

export async function revalidateOrg(t: Tx, orgId: string): Promise<number> {
  const ids = (await t.query('SELECT id FROM plots WHERE org_id=$1 AND deleted_at IS NULL', [orgId])).rows.map((r) => r.id);
  const rows = (await t.query(`${PLOT_SQL} WHERE p.org_id = $1 AND p.deleted_at IS NULL`, [orgId])).rows;
  const villages = (await t.query(`SELECT name, ST_X(geom) lon, ST_Y(geom) lat FROM villages WHERE org_id = $1 AND geom IS NOT NULL`, [orgId])).rows;
  const setIssues = validatePlotSet(rows.map(toInput), villages);
  for (const r of rows) {
    const issues = [...validatePlot(toInput(r)), ...(setIssues.get(r.id) ?? [])];
    await t.query(`INSERT INTO plot_issues (plot_id, org_id, plot_version, issues, dds_ready) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (plot_id) DO UPDATE SET plot_version = EXCLUDED.plot_version, issues = EXCLUDED.issues, dds_ready = EXCLUDED.dds_ready, computed_at = now()`,
      [r.id, r.org_id, r.version, JSON.stringify(issues), isDdsReady(issues)]);
  }
  return ids.length;
}
