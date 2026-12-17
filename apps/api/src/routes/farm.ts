// Farm-Management: Anbaukalender, Aufgaben mit Erinnerung, Feldbuch, Ernten, Umfragen, Mitgliederkonten.
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { guard, HttpError, isOnlyFarmer, tx } from '../http.js';

/** Standard-Anbaukalender (Selva Central/Nord, Peru). Monate 1–12. Von der Kooperative anpassbar über settings. */
export const CROP_CALENDAR: Record<'coffee' | 'cocoa', { month: number; kind: string; title: string }[]> = {
  coffee: [
    { month: 3, kind: 'pest_control', title: 'Monitoreo de broca y roya antes de cosecha' },
    { month: 4, kind: 'harvest', title: 'Inicio de cosecha selectiva (solo cerezo maduro)' },
    { month: 8, kind: 'pruning', title: 'Poda y deshije después de cosecha' },
    { month: 9, kind: 'shade_management', title: 'Regulación de sombra' },
    { month: 10, kind: 'fertilization', title: 'Primera fertilización (inicio de lluvias)' },
    { month: 12, kind: 'fertilization', title: 'Segunda fertilización' },
    { month: 11, kind: 'renovation', title: 'Renovación / siembra de plantones' },
  ],
  cocoa: [
    { month: 1, kind: 'pest_control', title: 'Control de moniliasis (retiro de mazorcas enfermas)' },
    { month: 3, kind: 'harvest', title: 'Cosecha principal (cada 15 días)' },
    { month: 7, kind: 'pruning', title: 'Poda de mantenimiento' },
    { month: 9, kind: 'fertilization', title: 'Abonamiento orgánico' },
    { month: 10, kind: 'shade_management', title: 'Manejo de sombra' },
  ],
};

export async function farmRoutes(app: FastifyInstance) {
  const scopeFarmer = (a: { roles: string[]; farmerId: string | null }, col: string, params: unknown[]) => {
    if (isOnlyFarmer(a as never)) { params.push(a.farmerId); return ` AND ${col} = $${params.length}`; }
    return '';
  };

  app.get('/tasks', async (req) => {
    const a = await guard(req, 'farm.read');
    const q = z.object({ from: z.string().optional(), to: z.string().optional(), open: z.coerce.boolean().optional() }).parse(req.query);
    return tx(a, async (t) => {
      const params: unknown[] = [q.from ?? '1900-01-01', q.to ?? '2999-12-31'];
      const s = scopeFarmer(a, 't.farmer_id', params);
      return (await t.query(`SELECT t.*, p.code plot_code, f.first_name || ' ' || f.last_name farmer FROM tasks t LEFT JOIN plots p ON p.id=t.plot_id LEFT JOIN farmers f ON f.id=t.farmer_id
        WHERE t.deleted_at IS NULL AND coalesce(t.due_at, '2999-01-01') BETWEEN $1 AND $2 ${q.open ? 'AND t.done_at IS NULL' : ''} ${s} ORDER BY t.due_at NULLS LAST LIMIT 2000`, params)).rows;
    });
  });

  /** Erzeugt Kalenderaufgaben für alle Parzellen einer Saison (idempotent je Parzelle/Titel/Datum). */
  app.post('/calendar/generate', async (req) => {
    const a = await guard(req, 'farm.write');
    const b = z.object({ year: z.number().int().min(2024).max(2100), remindDaysBefore: z.number().int().min(0).max(30).default(3) }).parse(req.body);
    return tx(a, async (t) => {
      const plots = (await t.query('SELECT id, farmer_id, crop FROM plots WHERE deleted_at IS NULL')).rows;
      let n = 0;
      for (const p of plots) {
        for (const c of CROP_CALENDAR[p.crop as 'coffee' | 'cocoa'] ?? []) {
          const due = `${b.year}-${String(c.month).padStart(2, '0')}-15`;
          const exists = await t.query('SELECT 1 FROM tasks WHERE plot_id=$1 AND title=$2 AND due_at=$3', [p.id, c.title, due]);
          if (exists.rowCount) continue;
          await t.query(`INSERT INTO tasks (id, org_id, farmer_id, plot_id, title, kind, due_at, remind_at, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7, ($7::date - $8::int)::timestamptz + interval '13 hours', $9)`,
            [randomUUID(), a.orgId, p.farmer_id, p.id, c.title, c.kind, due, b.remindDaysBefore, a.userId]);
          n++;
        }
      }
      return { created: n };
    });
  });

  app.get('/fieldbook', async (req) => {
    const a = await guard(req, 'farm.read');
    const q = z.object({ plotId: z.string().uuid().optional() }).parse(req.query);
    return tx(a, async (t) => {
      const params: unknown[] = [q.plotId ?? null];
      const s = scopeFarmer(a, 'p.farmer_id', params);
      return (await t.query(`SELECT e.*, p.code plot_code FROM fieldbook_entries e JOIN plots p ON p.id = e.plot_id WHERE e.deleted_at IS NULL AND ($1::uuid IS NULL OR e.plot_id = $1) ${s} ORDER BY e.date DESC LIMIT 2000`, params)).rows;
    });
  });

  app.get('/harvests', async (req) => {
    const a = await guard(req, 'farm.read');
    return tx(a, async (t) => {
      const params: unknown[] = [];
      const s = scopeFarmer(a, 'p.farmer_id', params);
      const rows = (await t.query(`SELECT h.*, p.code plot_code, coalesce(p.measured_area_ha, p.declared_area_ha) area_ha FROM harvests h JOIN plots p ON p.id = h.plot_id WHERE h.deleted_at IS NULL ${s} ORDER BY h.harvest_date DESC LIMIT 5000`, params)).rows;
      const bySeason = (await t.query(`SELECT h.season, h.product, sum(h.kg)::float kg, count(DISTINCT h.plot_id)::int plots FROM harvests h JOIN plots p ON p.id=h.plot_id WHERE h.deleted_at IS NULL ${s} GROUP BY 1,2 ORDER BY 1 DESC`, params)).rows;
      return { entries: rows, bySeason };
    });
  });

  // ---- Umfragen ----
  const Question = z.object({ id: z.string(), type: z.enum(['text', 'number', 'single', 'multi', 'yesno']), label: z.record(z.string()), options: z.array(z.object({ value: z.string(), label: z.record(z.string()) })).optional(), required: z.boolean().default(false) });

  app.get('/surveys', async (req) => {
    const a = await guard(req, 'farm.read');
    return tx(a, async (t) => (await t.query(`SELECT s.*, (SELECT count(*)::int FROM survey_responses r WHERE r.survey_id = s.id) responses FROM surveys s WHERE s.deleted_at IS NULL ORDER BY s.created_at DESC`)).rows);
  });

  app.post('/surveys', async (req) => {
    const a = await guard(req, 'survey.write');
    const b = z.object({ title: z.string().min(3).max(200), questions: z.array(Question).min(1).max(100) }).parse(req.body);
    return tx(a, async (t) => ({ id: (await t.query('INSERT INTO surveys (org_id, title, questions, created_by, updated_by) VALUES ($1,$2,$3,$4,$4) RETURNING id', [a.orgId, b.title, JSON.stringify(b.questions), a.userId])).rows[0].id }));
  });

  app.post('/surveys/:id/close', async (req) => {
    const a = await guard(req, 'survey.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => { await t.query('UPDATE surveys SET active=false, updated_by=$2 WHERE id=$1', [id, a.userId]); return { ok: true }; });
  });

  app.get('/surveys/:id/results', async (req) => {
    const a = await guard(req, 'survey.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const s = (await t.query('SELECT * FROM surveys WHERE id=$1', [id])).rows[0];
      if (!s) throw new HttpError(404, 'not_found');
      const responses = (await t.query('SELECT answers FROM survey_responses WHERE survey_id=$1 AND deleted_at IS NULL', [id])).rows.map((r) => r.answers);
      const summary = (s.questions as z.infer<typeof Question>[]).map((q) => {
        const vals = responses.map((r) => r[q.id]).filter((v) => v != null && v !== '');
        if (q.type === 'number') { const n = vals.map(Number).filter(Number.isFinite); return { id: q.id, n: n.length, mean: n.length ? n.reduce((x, y) => x + y, 0) / n.length : null }; }
        if (q.type === 'text') return { id: q.id, n: vals.length, samples: vals.slice(0, 20) };
        const counts: Record<string, number> = {};
        for (const v of vals.flat()) counts[String(v)] = (counts[String(v)] ?? 0) + 1;
        return { id: q.id, n: vals.length, counts };
      });
      return { survey: s, responses: responses.length, summary };
    });
  });

  // ---- Mitgliederkonten ----
  app.get('/accounts', async (req) => {
    const a = await guard(req, 'account.read');
    return tx(a, async (t) => {
      const params: unknown[] = [];
      const s = scopeFarmer(a, 'f.id', params);
      return (await t.query(`SELECT f.id farmer_id, f.code, f.first_name || ' ' || f.last_name farmer, coalesce(sum(e.amount_pen),0)::float balance_pen,
          coalesce(sum(e.amount_pen) FILTER (WHERE e.kind IN ('loan','advance','input_purchase','fee')),0)::float debits_pen, max(e.date) last_entry
        FROM farmers f LEFT JOIN account_entries e ON e.farmer_id = f.id WHERE f.deleted_at IS NULL ${s} GROUP BY f.id ORDER BY farmer`, params)).rows;
    });
  });

  app.get('/accounts/:farmerId', async (req) => {
    const a = await guard(req, 'account.read');
    const { farmerId } = z.object({ farmerId: z.string().uuid() }).parse(req.params);
    if (isOnlyFarmer(a) && farmerId !== a.farmerId) throw new HttpError(404, 'not_found');
    return tx(a, async (t) => (await t.query(`SELECT e.*, sum(e.amount_pen) OVER (ORDER BY e.date, e.created_at) AS running_balance FROM account_entries e WHERE farmer_id=$1 ORDER BY e.date, e.created_at`, [farmerId])).rows);
  });

  /** Buchung. Vorzeichen: Gutschrift an das Mitglied positiv, Belastung negativ. */
  app.post('/accounts/entries', async (req) => {
    const a = await guard(req, 'account.write');
    const b = z.object({ farmerId: z.string().uuid(), date: z.string(), kind: z.enum(['reception_credit', 'advance', 'loan', 'loan_repayment', 'fee', 'input_purchase', 'payment', 'premium', 'correction']), amountPen: z.number(), reference: z.string().max(200).optional() }).parse(req.body);
    const sign: Record<string, number> = { reception_credit: 1, premium: 1, loan_repayment: 1, advance: -1, loan: -1, fee: -1, input_purchase: -1, payment: -1, correction: 1 };
    const amount = b.kind === 'correction' ? b.amountPen : sign[b.kind] * Math.abs(b.amountPen);
    return tx(a, async (t) => ({ id: (await t.query('INSERT INTO account_entries (org_id, farmer_id, date, kind, amount_pen, reference, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [a.orgId, b.farmerId, b.date, b.kind, amount, b.reference ?? null, a.userId])).rows[0].id }));
  });

  app.post('/accounts/entries/:id/reverse', async (req) => {
    const a = await guard(req, 'account.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const e = (await t.query('SELECT * FROM account_entries WHERE id=$1', [id])).rows[0];
      if (!e) throw new HttpError(404, 'not_found');
      if ((await t.query('SELECT 1 FROM account_entries WHERE reverses_id=$1', [id])).rowCount) throw new HttpError(409, 'already_reversed');
      const r = await t.query(`INSERT INTO account_entries (org_id, farmer_id, date, kind, amount_pen, reference, reverses_id, created_by) VALUES ($1,$2,current_date,'correction',$3,$4,$5,$6) RETURNING id`,
        [a.orgId, e.farmer_id, -Number(e.amount_pen), `Storno ${e.reference ?? ''}`.trim(), id, a.userId]);
      return { id: r.rows[0].id };
    });
  });

  /** Gutschriften für Annahmen mit Preis, die noch nicht gebucht sind */
  app.post('/accounts/from-receptions', async (req) => {
    const a = await guard(req, 'account.write');
    return tx(a, async (t) => {
      const r = await t.query(`INSERT INTO account_entries (org_id, farmer_id, date, kind, amount_pen, reference, reception_id, created_by)
        SELECT r.org_id, r.farmer_id, r.received_at::date, 'reception_credit', round(r.weight_kg * r.price_per_kg_pen, 2), coalesce(r.receipt_no, 'Acopio'), r.id, $1
        FROM receptions r WHERE r.price_per_kg_pen IS NOT NULL AND r.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM account_entries e WHERE e.reception_id = r.id)`, [a.userId]);
      return { created: r.rowCount };
    });
  });
}
