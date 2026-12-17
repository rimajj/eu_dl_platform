// Legalitäts-Ampel je Parzelle (inkl. Bauer) und Risikobild der Kooperative.
// Automatische Punkte: Abgleich mit Referenzgebieten (SERNANP-Schutzgebiete, GEOSERFOR-Zonierung/Konzessionen).
import { scopeTraffic, type LegalDocState, type LegalFacts, type LegalRequirement, type Traffic } from '@chacra/shared';
import type { Tx } from '../db.js';

export async function loadCatalog(t: Tx): Promise<LegalRequirement[]> {
  return (await t.query('SELECT * FROM legal_requirements WHERE active ORDER BY code')).rows.map((r) => ({
    code: r.code, scope: r.scope, category: r.category, anyOfGroup: r.any_of_group ?? undefined, required: r.required,
    validityMonths: r.validity_months, automatic: r.automatic, legalBasis: r.legal_basis, authority: r.authority,
    ref: r.ref ?? undefined, appliesIf: r.applies_if ?? undefined,
  }));
}

/** Prüft Parzelle gegen Referenzgebiete. Gibt Zustände für die automatischen Anforderungen zurück. */
export async function automaticChecks(t: Tx, plotId: string): Promise<LegalDocState[] & { details?: unknown; insideAnp?: boolean }> {
  const loaded = Number((await t.query('SELECT count(*) c FROM reference_areas')).rows[0].c) > 0;
  const hits = (await t.query(`SELECT r.kind, r.name, r.source, r.source_date FROM reference_areas r, plots p
    WHERE p.id = $1 AND p.geom IS NOT NULL AND ST_Intersects(r.geom, CASE WHEN GeometryType(p.geom) = 'POINT' THEN ST_Buffer(p.geom::geography, 50)::geometry ELSE p.geom END)`, [plotId])).rows;
  const anp = hits.filter((h) => h.kind === 'anp' || h.kind === 'acr' || h.kind === 'reserva_indigena');
  const buffer = hits.filter((h) => h.kind === 'zona_amortiguamiento');
  const forest = hits.filter((h) => h.kind === 'bpp' || h.kind === 'concesion_forestal');
  const kinds = new Set((await t.query('SELECT DISTINCT kind FROM reference_areas')).rows.map((r) => r.kind as string));
  const st = (bad: unknown[], dataKinds: string[]): LegalDocState['status'] =>
    !loaded || !dataKinds.some((k) => kinds.has(k)) ? 'uploaded' : bad.length ? 'rejected' : 'verified';
  // 2.1: in der Pufferzone kein Ausschluss, aber "besondere Aufmerksamkeit" → gelb
  const anpStatus = anp.length ? 'rejected' : buffer.length ? 'uploaded' : st([], ['anp', 'acr']);
  const res = [
    { requirementCode: 'SERNANP_ANP', status: anpStatus },
    { requirementCode: 'GEOSERFOR_ZONIFICACION', status: st(forest, ['bpp', 'concesion_forestal', 'zonificacion_forestal']) },
    { requirementCode: 'FAJA_MARGINAL', status: st(hits.filter((h) => h.kind === 'faja_marginal'), ['faja_marginal']) },
    { requirementCode: 'PATRIMONIO_CULTURAL', status: st(hits.filter((h) => h.kind === 'patrimonio_cultural'), ['patrimonio_cultural']) },
  ] as LegalDocState[] & { details?: unknown; insideAnp?: boolean };
  res.insideAnp = anp.length > 0;
  res.details = { referenceDataLoaded: loaded, hits };
  return res;
}

async function docsFor(t: Tx, where: string, id: string): Promise<LegalDocState[]> {
  return (await t.query(`SELECT DISTINCT ON (requirement_code) requirement_code, status, expires_at FROM legal_documents
    WHERE ${where} = $1 AND deleted_at IS NULL ORDER BY requirement_code, (status = 'verified') DESC, expires_at DESC NULLS LAST, created_at DESC`, [id])).rows
    .map((r) => ({ requirementCode: r.requirement_code, status: r.status, expiresAt: r.expires_at }));
}

const rank: Record<Traffic, number> = { green: 0, grey: 1, yellow: 2, red: 3 };

export async function recomputeFarmer(t: Tx, farmerId: string): Promise<Traffic> {
  const catalog = await loadCatalog(t);
  const docs = await docsFor(t, 'farmer_id', farmerId);
  // Einwilligung zur Datenverarbeitung zählt als Dokument
  const consent = (await t.query(`SELECT 1 FROM consents WHERE farmer_id=$1 AND purpose='registry' AND revoked_at IS NULL LIMIT 1`, [farmerId])).rowCount;
  if (consent) docs.push({ requirementCode: 'CONSENTIMIENTO_DATOS', status: 'verified' });
  const f = (await t.query(`SELECT org_id, dni_enc IS NOT NULL AS has_dni, ppa_code, hires_workers,
      EXISTS (SELECT 1 FROM plots p WHERE p.farmer_id = farmers.id AND p.crop = 'coffee' AND p.deleted_at IS NULL) AS grows_coffee
    FROM farmers WHERE id=$1`, [farmerId])).rows[0];
  if (f?.has_dni && !docs.some((d) => d.requirementCode === 'DNI')) docs.push({ requirementCode: 'DNI', status: 'uploaded' });
  if (f?.ppa_code && !docs.some((d) => d.requirementCode === 'PADRON_PRODUCTORES')) docs.push({ requirementCode: 'PADRON_PRODUCTORES', status: 'uploaded' });
  const facts: LegalFacts = { hiresWorkers: f?.hires_workers, crop: f?.grows_coffee ? 'coffee' : 'cocoa' };
  const r = scopeTraffic('farmer', docs, catalog, new Date(), facts);
  await t.query(`INSERT INTO farmer_legality (farmer_id, org_id, traffic, items) VALUES ($1,$2,$3,$4)
    ON CONFLICT (farmer_id) DO UPDATE SET traffic = EXCLUDED.traffic, items = EXCLUDED.items, computed_at = now()`, [farmerId, f.org_id, r.overall, JSON.stringify(r.items)]);
  return r.overall;
}

export async function recomputePlot(t: Tx, plotId: string, farmerTraffic?: Traffic): Promise<Traffic> {
  const catalog = await loadCatalog(t);
  const p = (await t.query('SELECT org_id, farmer_id, crop, irrigated, coalesce(measured_area_ha, declared_area_ha, 0)::float AS area_ha FROM plots WHERE id=$1', [plotId])).rows[0];
  if (!p) return 'grey';
  const docs = await docsFor(t, 'plot_id', plotId);
  const auto = await automaticChecks(t, plotId);
  // 2.1: Im Schutzgebiet ist Anbau nur mit Schutzvereinbarung zulässig – liegt sie vor, gilt ihr Status
  const acuerdo = docs.find((d) => d.requirementCode === 'ACUERDO_CONSERVACION_ANP');
  for (const d of auto) {
    if (docs.some((x) => x.requirementCode === d.requirementCode)) continue;
    docs.push(d.requirementCode === 'SERNANP_ANP' && auto.insideAnp && acuerdo ? { ...d, status: acuerdo.status, expiresAt: acuerdo.expiresAt } : d);
  }
  const facts: LegalFacts = { insideAnp: auto.insideAnp, irrigated: p.irrigated, crop: p.crop, areaHa: p.area_ha };
  const r = scopeTraffic('plot', docs, catalog, new Date(), facts);
  const ft = farmerTraffic ?? (await recomputeFarmer(t, p.farmer_id));
  const overall = rank[ft] > rank[r.overall] ? ft : r.overall;
  await t.query(`INSERT INTO plot_legality (plot_id, org_id, traffic, items) VALUES ($1,$2,$3,$4)
    ON CONFLICT (plot_id) DO UPDATE SET traffic = EXCLUDED.traffic, items = EXCLUDED.items, computed_at = now()`,
    [plotId, p.org_id, overall, JSON.stringify({ plot: r.items, farmerTraffic: ft, automatic: auto.details })]);
  return overall;
}

export async function recomputeOrgLegality(t: Tx, orgId: string): Promise<number> {
  const farmers = (await t.query('SELECT id FROM farmers WHERE org_id=$1 AND deleted_at IS NULL', [orgId])).rows;
  const ft = new Map<string, Traffic>();
  for (const f of farmers) ft.set(f.id, await recomputeFarmer(t, f.id));
  const plots = (await t.query('SELECT id, farmer_id FROM plots WHERE org_id=$1 AND deleted_at IS NULL', [orgId])).rows;
  for (const p of plots) await recomputePlot(t, p.id, ft.get(p.farmer_id));
  return plots.length;
}

/** Status der Kooperativen-Dokumente (RUC, Partida, Arbeitsrichtlinie …) */
export async function cooperativeTraffic(t: Tx, orgId: string) {
  const catalog = await loadCatalog(t);
  const docs = (await t.query(`SELECT DISTINCT ON (requirement_code) requirement_code, status, expires_at FROM legal_documents
    WHERE org_id=$1 AND plot_id IS NULL AND farmer_id IS NULL AND deleted_at IS NULL ORDER BY requirement_code, (status='verified') DESC, expires_at DESC NULLS LAST`, [orgId])).rows
    .map((r) => ({ requirementCode: r.requirement_code, status: r.status, expiresAt: r.expires_at }));
  return scopeTraffic('cooperative', docs, catalog);
}
