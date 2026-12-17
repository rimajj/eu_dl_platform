// Entwaldungsprüfung (Ausführung im Python-Worker), Prüffälle und Alarme.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { guard, HttpError, tx } from '../http.js';

export async function checkRoutes(app: FastifyInstance) {
  /** Neuprüfung anstoßen: einzelne Parzellen oder alle der Kooperative */
  app.post('/checks/run', async (req) => {
    const a = await guard(req, 'check.run');
    const b = z.object({ plotIds: z.array(z.string().uuid()).max(5000).optional(), all: z.boolean().optional() }).parse(req.body);
    return tx(a, async (t) => {
      const ids = b.all ? (await t.query('SELECT id FROM plots WHERE deleted_at IS NULL AND geom IS NOT NULL')).rows.map((r) => r.id) : b.plotIds ?? [];
      for (const id of ids) await t.query(`INSERT INTO jobs (kind, payload) VALUES ('deforestation_check', jsonb_build_object('plot_id', $1::text, 'trigger', 'manual'))`, [id]);
      return { queued: ids.length };
    });
  });

  app.get('/checks/summary', async (req) => {
    const a = await guard(req, 'check.read');
    return tx(a, async (t) => {
      const latest = (await t.query(`SELECT coalesce(x.status, 'pending') status, count(*)::int n FROM plots p
        LEFT JOIN LATERAL (SELECT status FROM deforestation_checks d WHERE d.plot_id = p.id ORDER BY created_at DESC LIMIT 1) x ON true
        WHERE p.deleted_at IS NULL GROUP BY 1`)).rows;
      const queue = (await t.query(`SELECT count(*)::int n FROM jobs WHERE kind='deforestation_check' AND status IN ('queued','running')`)).rows[0].n;
      const datasets = (await t.query(`SELECT datasets, provider, method_version, created_at FROM deforestation_checks ORDER BY created_at DESC LIMIT 1`)).rows[0];
      return { byStatus: latest, queue, lastRun: datasets ?? null };
    });
  });

  app.get('/reviews', async (req) => {
    const a = await guard(req, 'check.read');
    const q = z.object({ state: z.string().optional() }).parse(req.query);
    return tx(a, async (t) => (await t.query(`SELECT rc.*, p.code AS plot_code, f.first_name || ' ' || f.last_name AS farmer, dc.status AS check_status, dc.motive, dc.reasons,
        (SELECT count(*)::int FROM review_events e WHERE e.case_id = rc.id) AS events
      FROM review_cases rc JOIN plots p ON p.id = rc.plot_id JOIN farmers f ON f.id = p.farmer_id JOIN deforestation_checks dc ON dc.id = rc.check_id
      WHERE ($1::text IS NULL OR rc.state = $1) ORDER BY rc.state, rc.opened_at`, [q.state ?? null])).rows);
  });

  app.get('/reviews/:id', async (req) => {
    const a = await guard(req, 'check.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const c = (await t.query(`SELECT rc.*, p.code plot_code, p.planting_year, p.agroforestry, dc.status check_status, dc.reasons, dc.evidence, dc.datasets
        FROM review_cases rc JOIN plots p ON p.id = rc.plot_id JOIN deforestation_checks dc ON dc.id = rc.check_id WHERE rc.id=$1`, [id])).rows[0];
      if (!c) throw new HttpError(404, 'not_found');
      const events = (await t.query('SELECT * FROM review_events WHERE case_id=$1 ORDER BY created_at', [id])).rows;
      return { ...c, events };
    });
  });

  /**
   * Entscheidung über einen Prüffall. Voraussetzungen (dokumentierter Ablauf):
   * mindestens ein Beleg (Foto, Feldbesuch oder Pflanzjahr) UND eine Stellungnahme der Kooperative.
   * Freigabe ist für "mögliche Entwaldung" nur mit Feldbesuch möglich.
   */
  app.post('/reviews/:id/decide', async (req) => {
    const a = await guard(req, 'review.decide');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().min(10).max(4000) }).parse(req.body);
    return tx(a, async (t) => {
      const c = (await t.query(`SELECT rc.*, dc.status check_status FROM review_cases rc JOIN deforestation_checks dc ON dc.id = rc.check_id WHERE rc.id=$1 FOR UPDATE OF rc`, [id])).rows[0];
      if (!c) throw new HttpError(404, 'not_found');
      if (!['open', 'in_progress'].includes(c.state)) throw new HttpError(409, 'already_decided');
      const kinds = new Set((await t.query('SELECT kind FROM review_events WHERE case_id=$1', [id])).rows.map((r) => r.kind));
      if (b.decision === 'approved') {
        if (!['photo', 'field_visit', 'planting_year'].some((k) => kinds.has(k))) throw new HttpError(422, 'evidence_missing');
        if (!kinds.has('coop_statement')) throw new HttpError(422, 'coop_statement_missing');
        if (c.check_status === 'possible_deforestation' && !kinds.has('field_visit')) throw new HttpError(422, 'field_visit_required');
      }
      await t.query(`INSERT INTO review_events (id, org_id, case_id, kind, data, created_by) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
        [a.orgId, id, b.decision === 'approved' ? 'approve' : 'reject', JSON.stringify({ note: b.note }), a.userId]);
      await t.query(`UPDATE review_cases SET state=$2, decided_at=now(), decided_by=$3, decision_note=$4, updated_by=$3 WHERE id=$1`, [id, b.decision, a.userId, b.note]);
      return { ok: true };
    });
  });

  app.get('/alerts', async (req) => {
    const a = await guard(req, 'check.read');
    return tx(a, async (t) => (await t.query(`SELECT al.*, p.code plot_code FROM alerts al LEFT JOIN plots p ON p.id = al.plot_id
      WHERE al.acknowledged_at IS NULL ORDER BY al.created_at DESC LIMIT 500`)).rows);
  });

  app.post('/alerts/:id/ack', async (req) => {
    const a = await guard(req, 'review.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      await t.query('UPDATE alerts SET acknowledged_at=now(), acknowledged_by=$2 WHERE id=$1', [id, a.userId]);
      return { ok: true };
    });
  });
}
