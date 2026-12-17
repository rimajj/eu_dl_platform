// Rückverfolgbarkeit: Annahme (Acopio) → Verarbeitung (Fermentation, Trocknung, Beneficio …) → Export-Lot.
// Jede Einheit trägt die Menge aller Parzellen, aus denen sie stammen kann. Keine Vermischung mit unbekannter Herkunft.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { combine, plausibleYield, TraceError, type TraceUnit } from '@chacra/shared';
import { asSystem, type Tx } from '../db.js';
import { guard, HttpError, tx } from '../http.js';
import type { AuthCtx } from '../auth/routes.js';
import { loadLotBundle } from '../services/lots.js';
import { plotSheetPdf, riskPdf } from '../services/pdf.js';
import { randomToken } from '../crypto.js';

const Input = z.object({ kind: z.enum(['reception', 'process']), id: z.string().uuid(), kg: z.number().positive() });

async function units(t: Tx, inputs: z.infer<typeof Input>[]): Promise<{ list: { unit: TraceUnit; kgUsed: number }[]; available: Map<string, number> }> {
  const list: { unit: TraceUnit; kgUsed: number }[] = [];
  const available = new Map<string, number>();
  for (const i of inputs) {
    const row = i.kind === 'reception'
      ? (await t.query('SELECT id, weight_kg, plot_ids FROM receptions WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [i.id])).rows[0]
      : (await t.query('SELECT id, output_kg AS weight_kg, plot_ids FROM process_steps WHERE id=$1 FOR UPDATE', [i.id])).rows[0];
    if (!row) throw new HttpError(404, 'input_not_found', { id: i.id });
    const used = Number((await t.query('SELECT coalesce(sum(kg_used),0) s FROM trace_links WHERE source_kind=$1 AND source_id=$2', [i.kind, i.id])).rows[0].s);
    available.set(i.id, Number(row.weight_kg) - used);
    list.push({ unit: { id: row.id, kind: i.kind, weightKg: Number(row.weight_kg), plotIds: row.plot_ids }, kgUsed: i.kg });
  }
  return { list, available };
}

const STEP_FACTOR: Record<string, 'cherry_to_parchment' | 'parchment_to_green' | 'wet_to_dry' | undefined> = {
  'coffee_cherry>coffee_parchment': 'cherry_to_parchment', 'coffee_parchment>coffee_green': 'parchment_to_green', 'cocoa_wet>cocoa_dry': 'wet_to_dry',
};

/** Zugriff auf ein Lot: Eigentümer oder freigegeben (share_grants) */
export async function lotAccess(a: AuthCtx, lotId: string): Promise<'owner' | 'shared'> {
  return asSystem(async (t) => {
    const l = (await t.query('SELECT org_id FROM lots WHERE id=$1', [lotId])).rows[0];
    if (!l) throw new HttpError(404, 'not_found');
    if (l.org_id === a.orgId) return 'owner';
    const g = await t.query(`SELECT 1 FROM share_grants WHERE from_org_id=$1 AND to_org_id=$2 AND revoked_at IS NULL AND (scope='all_lots' OR (scope='lot' AND lot_id=$3))`, [l.org_id, a.orgId, lotId]);
    if (!g.rowCount) throw new HttpError(404, 'not_found');
    return 'shared';
  });
}

export async function traceRoutes(app: FastifyInstance) {
  app.get('/receptions', async (req) => {
    const a = await guard(req, 'trace.read');
    return tx(a, async (t) => (await t.query(`SELECT r.*, f.first_name || ' ' || f.last_name AS farmer,
        r.weight_kg - coalesce((SELECT sum(kg_used) FROM trace_links l WHERE l.source_kind='reception' AND l.source_id=r.id),0) AS available_kg
      FROM receptions r JOIN farmers f ON f.id = r.farmer_id WHERE r.deleted_at IS NULL ORDER BY r.received_at DESC LIMIT 1000`)).rows);
  });

  app.get('/process-steps', async (req) => {
    const a = await guard(req, 'trace.read');
    return tx(a, async (t) => (await t.query(`SELECT s.*, s.output_kg - coalesce((SELECT sum(kg_used) FROM trace_links l WHERE l.source_kind='process' AND l.source_id=s.id),0) AS available_kg
      FROM process_steps s ORDER BY s.started_at DESC LIMIT 1000`)).rows);
  });

  app.post('/process-steps', async (req) => {
    const a = await guard(req, 'trace.write');
    const b = z.object({
      kind: z.enum(['fermentation', 'drying', 'beneficio', 'hulling', 'sorting', 'blending']), inputs: z.array(Input).min(1).max(500),
      outputKg: z.number().positive(), outputProduct: z.string(), startedAt: z.string().optional(), endedAt: z.string().optional(), notes: z.string().max(2000).optional(),
    }).parse(req.body);
    return tx(a, async (t) => {
      const { list, available } = await units(t, b.inputs);
      let res;
      try { res = combine(list, available, b.outputKg); } catch (e) { if (e instanceof TraceError) throw new HttpError(422, e.code, e.message); throw e; }
      const id = (await t.query(`INSERT INTO process_steps (org_id, kind, started_at, ended_at, output_product, output_kg, input_kg, plot_ids, notes, created_by)
        VALUES ($1,$2,coalesce($3::timestamptz, now()),$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [a.orgId, b.kind, b.startedAt ?? null, b.endedAt ?? null, b.outputProduct, b.outputKg, res.inputKg, res.plotIds, b.notes ?? null, a.userId])).rows[0].id;
      for (const i of b.inputs) await t.query('INSERT INTO trace_links (org_id, target_kind, target_id, source_kind, source_id, kg_used) VALUES ($1,$2,$3,$4,$5,$6)', [a.orgId, 'process', id, i.kind, i.id, i.kg]);
      // Plausibilität der Ausbeute (Warnung, kein Fehler)
      const inProducts = new Set<string>();
      for (const i of b.inputs) {
        const p = i.kind === 'reception' ? (await t.query('SELECT product FROM receptions WHERE id=$1', [i.id])).rows[0]?.product : (await t.query('SELECT output_product product FROM process_steps WHERE id=$1', [i.id])).rows[0]?.product;
        if (p) inProducts.add(p);
      }
      const factor = inProducts.size === 1 ? STEP_FACTOR[`${[...inProducts][0]}>${b.outputProduct}`] : undefined;
      const warning = factor && !plausibleYield(factor, res.yieldPct) ? `yield_implausible:${res.yieldPct.toFixed(1)}%` : null;
      return { id, plotIds: res.plotIds, yieldPct: res.yieldPct, warning };
    });
  });

  app.post('/lots', async (req) => {
    const a = await guard(req, 'lot.write');
    const b = z.object({
      code: z.string().min(1).max(50), product: z.string(), hsCode: z.string().regex(/^\d{2,10}$/), description: z.string().min(3).max(150),
      inputs: z.array(Input).min(1).max(500), weightKg: z.number().positive(), exporterOrgId: z.string().uuid().optional(), importerOrgId: z.string().uuid().optional(),
      containerNo: z.string().optional(),
    }).parse(req.body);
    return tx(a, async (t) => {
      const { list, available } = await units(t, b.inputs);
      let res;
      try { res = combine(list, available, b.weightKg); } catch (e) { if (e instanceof TraceError) throw new HttpError(422, e.code, e.message); throw e; }
      const id = (await t.query(`INSERT INTO lots (org_id, code, product, hs_code, description, weight_kg, input_kg, plot_ids, exporter_org_id, importer_org_id, container_no, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [a.orgId, b.code, b.product, b.hsCode, b.description, b.weightKg, res.inputKg, res.plotIds, b.exporterOrgId ?? null, b.importerOrgId ?? null, b.containerNo ?? null, a.userId])).rows[0].id;
      for (const i of b.inputs) await t.query('INSERT INTO trace_links (org_id, target_kind, target_id, source_kind, source_id, kg_used) VALUES ($1,$2,$3,$4,$5,$6)', [a.orgId, 'lot', id, i.kind, i.id, i.kg]);
      return { id, plotIds: res.plotIds };
    });
  });

  app.get('/lots', async (req) => {
    const a = await guard(req, 'lot.read');
    const own = await tx(a, async (t) => (await t.query(`SELECT l.id, l.code, l.product, l.hs_code, l.description, l.weight_kg, cardinality(l.plot_ids) AS plots, l.status, l.created_at, 'owner' AS access,
        (SELECT status FROM dds d WHERE d.lot_id = l.id ORDER BY created_at DESC LIMIT 1) AS dds_status FROM lots l ORDER BY l.created_at DESC`)).rows);
    const shared = await asSystem(async (t) => (await t.query(`SELECT l.id, l.code, l.product, l.hs_code, l.description, l.weight_kg, cardinality(l.plot_ids) AS plots, l.status, l.created_at, 'shared' AS access, o.name AS from_org
      FROM lots l JOIN organizations o ON o.id = l.org_id JOIN share_grants g ON g.from_org_id = l.org_id AND g.to_org_id = $1 AND g.revoked_at IS NULL AND (g.scope='all_lots' OR g.lot_id = l.id)
      WHERE l.org_id <> $1 ORDER BY l.created_at DESC`, [a.orgId])).rows);
    return [...own, ...shared];
  });

  app.get('/lots/:id', async (req) => {
    const a = await guard(req, 'lot.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const access = await lotAccess(a, id);
    const run = access === 'owner' ? (fn: (t: Tx) => Promise<any>) => tx(a, fn) : asSystem;
    return run(async (t) => {
      const anonymize = access === 'shared' && !(await t.query(`SELECT 1 FROM share_grants g JOIN lots l ON l.org_id = g.from_org_id WHERE l.id=$1 AND g.to_org_id=$2 AND g.revoked_at IS NULL AND g.include_producer_names`, [id, a.orgId])).rowCount;
      const b = await loadLotBundle(t, id, { anonymize });
      const tree = (await t.query(`WITH RECURSIVE tr AS (
          SELECT target_kind, target_id, source_kind, source_id, kg_used, 1 AS depth FROM trace_links WHERE target_kind='lot' AND target_id=$1
          UNION ALL SELECT l.target_kind, l.target_id, l.source_kind, l.source_id, l.kg_used, tr.depth + 1 FROM trace_links l JOIN tr ON l.target_kind='process' AND l.target_id = tr.source_id AND tr.source_kind='process')
        SELECT * FROM tr ORDER BY depth`, [id])).rows;
      const dds = (await t.query('SELECT id, status, reference_number, verification_number, environment, submitted_at FROM dds WHERE lot_id=$1 ORDER BY created_at DESC', [id])).rows;
      const plots = anonymize ? b!.plots.map((p) => ({ ...p, farmer: p.plotCode, farmerId: undefined })) : b!.plots;
      return { ...b, plots, tree, dds, access };
    });
  });

  app.get('/lots/:id/geojson', async (req, reply) => {
    const a = await guard(req, 'lot.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const access = await lotAccess(a, id);
    const b = await (access === 'owner' ? tx(a, (t) => loadLotBundle(t, id)) : asSystem((t) => loadLotBundle(t, id, { anonymize: true })));
    reply.header('Content-Type', 'application/geo+json').header('Content-Disposition', `attachment; filename="${b!.lot.code}.geojson"`);
    return b!.geojson;
  });

  app.get('/lots/:id/risk', async (req) => {
    const a = await guard(req, 'lot.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const access = await lotAccess(a, id);
    const b = await (access === 'owner' ? tx(a, (t) => loadLotBundle(t, id)) : asSystem((t) => loadLotBundle(t, id, { anonymize: true })));
    return { lot: { code: b!.lot.code, weightKg: b!.lot.weight_kg, hsCode: b!.lot.hs_code }, generatedAt: new Date().toISOString(), regulation: 'EU 2023/1115 as amended by EU 2025/2650', ...b!.risk, plots: b!.plots.map(({ geometry: _g, ...p }) => (access === 'shared' ? { ...p, farmer: undefined, farmerId: undefined } : p)) };
  });

  app.get('/lots/:id/risk.pdf', async (req, reply) => {
    const a = await guard(req, 'lot.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({ lang: z.enum(['es', 'en', 'de']).default('es') }).parse(req.query);
    const access = await lotAccess(a, id);
    const b = await (access === 'owner' ? tx(a, (t) => loadLotBundle(t, id)) : asSystem((t) => loadLotBundle(t, id, { anonymize: true })));
    reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="riesgo_${b!.lot.code}.pdf"`);
    return riskPdf(b!, q.lang);
  });

  app.get('/plots/:id/sheet.pdf', async (req, reply) => {
    const a = await guard(req, 'plot.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const q = z.object({ lang: z.enum(['es', 'en', 'de']).default('es') }).parse(req.query);
    const p = await tx(a, async (t) => {
      const p = (await t.query(`SELECT p.*, ST_AsGeoJSON(p.geom, 7)::json AS geometry, f.first_name || ' ' || f.last_name AS farmer, f.code farmer_code, pi.issues,
          (SELECT row_to_json(x) FROM (SELECT traffic, items->'plot' AS items FROM plot_legality WHERE plot_id = p.id) x) AS legality
        FROM plots p JOIN farmers f ON f.id = p.farmer_id LEFT JOIN plot_issues pi ON pi.plot_id = p.id WHERE p.id=$1`, [id])).rows[0];
      if (!p) throw new HttpError(404, 'not_found');
      p.checks = (await t.query('SELECT * FROM deforestation_checks WHERE plot_id=$1 ORDER BY created_at DESC LIMIT 1', [id])).rows;
      return p;
    });
    reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `inline; filename="ficha_${p.code}.pdf"`);
    return plotSheetPdf(p, q.lang);
  });

  /**
   * Freigabe an Exporteur/Importeur oder öffentliche Käuferseite.
   * Voraussetzung: alle Bauern des Lots haben die Einwilligung "eudr_dds"; Namen nur mit "share_importer".
   */
  app.post('/lots/:id/share', async (req) => {
    const a = await guard(req, 'share.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ toOrgId: z.string().uuid().optional(), public: z.boolean().default(false), includeProducerNames: z.boolean().default(false), purpose: z.string().min(3).max(300) }).parse(req.body);
    if (!b.toOrgId && !b.public) throw new HttpError(400, 'recipient_required');
    return tx(a, async (t) => {
      const lot = (await t.query('SELECT plot_ids FROM lots WHERE id=$1', [id])).rows[0];
      if (!lot) throw new HttpError(404, 'not_found');
      const purposes = b.includeProducerNames ? ['eudr_dds', 'share_importer'] : ['eudr_dds'];
      if (b.public) purposes.push('share_public_buyer_page');
      const missing = (await t.query(`SELECT DISTINCT f.id, f.code, p_need.purpose FROM plots p JOIN farmers f ON f.id = p.farmer_id CROSS JOIN unnest($2::text[]) AS p_need(purpose)
        WHERE p.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM consents c WHERE c.farmer_id = f.id AND c.purpose = p_need.purpose AND c.revoked_at IS NULL)`, [lot.plot_ids, purposes])).rows;
      if (missing.length) throw new HttpError(422, 'consent_missing', missing);
      const token = b.public ? randomToken(18) : null;
      const g = (await t.query(`INSERT INTO share_grants (from_org_id, to_org_id, lot_id, scope, purpose, include_producer_names, public_token, granted_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [a.orgId, b.toOrgId ?? null, id, b.public ? 'public_lot_page' : 'lot', b.purpose, b.includeProducerNames, token, a.userId])).rows[0];
      return { id: g.id, publicToken: token };
    });
  });

  app.post('/shares/:id/revoke', async (req) => {
    const a = await guard(req, 'share.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const r = await t.query('UPDATE share_grants SET revoked_at = now() WHERE id=$1 AND from_org_id=$2 AND revoked_at IS NULL', [id, a.orgId]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
      return { ok: true };
    });
  });

  app.get('/shares', async (req) => {
    const a = await guard(req, 'lot.read');
    return asSystem(async (t) => (await t.query(`SELECT g.*, l.code lot_code, o.name to_org FROM share_grants g LEFT JOIN lots l ON l.id = g.lot_id LEFT JOIN organizations o ON o.id = g.to_org_id
      WHERE g.from_org_id = $1 OR g.to_org_id = $1 ORDER BY g.granted_at DESC`, [a.orgId])).rows);
  });
}
