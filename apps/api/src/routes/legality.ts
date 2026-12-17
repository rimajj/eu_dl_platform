import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { riskPicture, type Traffic } from '@chacra/shared';
import { guard, HttpError, isOnlyFarmer, tx } from '../http.js';
import { cooperativeTraffic, loadCatalog, recomputeOrgLegality, recomputePlot } from '../services/legality.js';

export async function legalityRoutes(app: FastifyInstance) {
  app.get('/legal/requirements', async (req) => {
    const a = await guard(req, 'legal.read');
    return tx(a, (t) => loadCatalog(t));
  });

  app.get('/legal/plots/:id', async (req) => {
    const a = await guard(req, 'legal.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const p = (await t.query('SELECT farmer_id FROM plots WHERE id=$1', [id])).rows[0];
      if (!p || (isOnlyFarmer(a) && p.farmer_id !== a.farmerId)) throw new HttpError(404, 'not_found');
      const traffic = await recomputePlot(t, id);
      const cache = (await t.query('SELECT items FROM plot_legality WHERE plot_id=$1', [id])).rows[0];
      const farmer = (await t.query('SELECT traffic, items FROM farmer_legality WHERE farmer_id=$1', [p.farmer_id])).rows[0];
      const docs = (await t.query(`SELECT id, requirement_code, plot_id, farmer_id, file_id, number, issued_at, expires_at, status, verified_at, notes
        FROM legal_documents WHERE (plot_id=$1 OR farmer_id=$2) AND deleted_at IS NULL ORDER BY created_at DESC`, [id, p.farmer_id])).rows;
      return { traffic, plot: cache?.items, farmer, documents: docs };
    });
  });

  app.post('/legal/documents/:id/verify', async (req) => {
    const a = await guard(req, 'legal.verify');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ status: z.enum(['verified', 'rejected']), notes: z.string().max(1000).optional() }).parse(req.body);
    return tx(a, async (t) => {
      const r = await t.query(`UPDATE legal_documents SET status=$2, verified_by=$3, verified_at=now(), notes=coalesce($4, notes), updated_by=$3 WHERE id=$1 RETURNING plot_id, farmer_id`, [id, b.status, a.userId, b.notes ?? null]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
      if (r.rows[0].plot_id) await recomputePlot(t, r.rows[0].plot_id);
      return { ok: true };
    });
  });

  /** Kooperative: eigene Dokumente (RUC usw.) direkt anlegen */
  app.post('/legal/cooperative-documents', async (req) => {
    const a = await guard(req, 'org.admin');
    const b = z.object({ id: z.string().uuid(), requirementCode: z.string(), fileId: z.string().uuid().optional(), number: z.string().optional(), issuedAt: z.string().optional(), expiresAt: z.string().optional() }).parse(req.body);
    return tx(a, async (t) => {
      await t.query(`INSERT INTO legal_documents (id, org_id, requirement_code, file_id, number, issued_at, expires_at, status, verified_by, verified_at, updated_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'verified',$8, now(), $8)`, [b.id, a.orgId, b.requirementCode, b.fileId ?? null, b.number ?? null, b.issuedAt ?? null, b.expiresAt ?? null, a.userId]);
      return { ok: true };
    });
  });

  /** Risikobild der Kooperative: Ampelverteilung, häufigste Lücken, ablaufende Dokumente */
  app.get('/legal/risk', async (req) => {
    const a = await guard(req, 'legal.read');
    return tx(a, async (t) => {
      const plots = (await t.query(`SELECT pl.traffic FROM plot_legality pl JOIN plots p ON p.id = pl.plot_id WHERE p.deleted_at IS NULL`)).rows.map((r) => r.traffic as Traffic);
      const farmers = (await t.query(`SELECT traffic FROM farmer_legality`)).rows.map((r) => r.traffic as Traffic);
      const gaps = (await t.query(`SELECT item->>'code' AS code, count(*)::int AS n FROM plot_legality, jsonb_array_elements(items->'plot') item
        WHERE item->>'traffic' = 'red' AND (item->>'required')::boolean GROUP BY 1 ORDER BY 2 DESC`)).rows;
      const expiring = (await t.query(`SELECT d.id, d.requirement_code, d.expires_at, d.plot_id, d.farmer_id FROM legal_documents d
        WHERE d.expires_at IS NOT NULL AND d.expires_at < now() + interval '60 days' AND d.deleted_at IS NULL ORDER BY d.expires_at LIMIT 100`)).rows;
      const defo = (await t.query(`SELECT status, count(*)::int n FROM (SELECT DISTINCT ON (plot_id) plot_id, status FROM deforestation_checks ORDER BY plot_id, created_at DESC) x GROUP BY status`)).rows;
      return { plots: riskPicture(plots), farmers: riskPicture(farmers), cooperative: await cooperativeTraffic(t, a.orgId), gaps, expiring, deforestation: defo };
    });
  });

  app.post('/legal/recompute', async (req) => {
    const a = await guard(req, 'legal.write');
    return tx(a, async (t) => ({ plots: await recomputeOrgLegality(t, a.orgId) }));
  });
}
