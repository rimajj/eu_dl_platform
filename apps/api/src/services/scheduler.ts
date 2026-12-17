// Leichter Zeitplaner im API-Prozess (keine zusätzliche Infrastruktur):
//  - Legalitäts-Neuberechnung aus der Job-Queue
//  - DDS-Status abfragen (frühestens 1 h nach Einreichung, laut EU-Empfehlung; Mock sofort)
//  - Erinnerungen für Aufgaben (SMS/WhatsApp nur mit Einwilligung "sms_contact")
//  - Meldung ablaufender Legalitätsdokumente als Alarm
// Die rechenintensive Entwaldungsprüfung läuft im Python-Worker.
import type { FastifyBaseLogger } from 'fastify';
import { asSystem } from '../db.js';
import { recomputeFarmer, recomputePlot } from './legality.js';
import { traces } from '../traces/gateway.js';
import { otpSender } from '../auth/otp.js';
import { decryptField } from '../crypto.js';

export async function runLegalityJobs(limit = 200): Promise<number> {
  return asSystem(async (t) => {
    const jobs = (await t.query(`UPDATE jobs SET status='running', locked_at=now(), locked_by='api' WHERE id IN (
      SELECT id FROM jobs WHERE kind='legality_changed' AND status='queued' AND run_after <= now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id, payload`, [limit])).rows;
    for (const j of jobs) {
      try {
        if (j.payload.plot_id) await recomputePlot(t, j.payload.plot_id);
        else if (j.payload.farmer_id) {
          await recomputeFarmer(t, j.payload.farmer_id);
          for (const p of (await t.query('SELECT id FROM plots WHERE farmer_id=$1', [j.payload.farmer_id])).rows) await recomputePlot(t, p.id);
        }
        await t.query(`UPDATE jobs SET status='done', finished_at=now() WHERE id=$1`, [j.id]);
      } catch (e) {
        await t.query(`UPDATE jobs SET status='failed', last_error=$2, attempts=attempts+1 WHERE id=$1`, [j.id, (e as Error).message]);
      }
    }
    return jobs.length;
  });
}

export async function pollDds(): Promise<number> {
  const g = traces();
  const minAge = g.mode === 'mock' ? '0 seconds' : '1 hour';
  const rows = await asSystem(async (t) => (await t.query(`SELECT id, traces_uuid FROM dds WHERE status='SUBMITTED' AND environment=$1 AND traces_uuid IS NOT NULL
    AND submitted_at < now() - $2::interval AND (last_polled_at IS NULL OR last_polled_at < now() - interval '15 minutes') LIMIT 100`, [g.mode, minAge])).rows);
  if (!rows.length) return 0;
  const info = await g.getDds(rows.map((r) => r.traces_uuid));
  await asSystem(async (t) => {
    for (const r of rows) {
      const o = info.find((x) => x.uuid === r.traces_uuid);
      await t.query(`UPDATE dds SET last_polled_at=now(), status=coalesce($2, status), reference_number=coalesce($3, reference_number), verification_number=coalesce($4, verification_number), rejection_reason=coalesce($5, rejection_reason) WHERE id=$1`,
        [r.id, o?.status ?? null, o?.referenceNumber ?? null, o?.verificationNumber ?? null, o?.rejectionReason ?? null]);
    }
  });
  return rows.length;
}

export async function sendReminders(): Promise<number> {
  return asSystem(async (t) => {
    const due = (await t.query(`SELECT t.id, t.title, t.due_at, f.phone_enc, u.locale FROM tasks t JOIN farmers f ON f.id = t.farmer_id
      LEFT JOIN memberships m ON m.farmer_id = f.id LEFT JOIN users u ON u.id = m.user_id
      WHERE t.remind_at <= now() AND t.reminded_at IS NULL AND t.done_at IS NULL AND t.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM consents c WHERE c.farmer_id = f.id AND c.purpose = 'sms_contact' AND c.revoked_at IS NULL) LIMIT 100`)).rows;
    for (const d of due) {
      const phone = decryptField(d.phone_enc);
      if (phone) await otpSender().send(phone, `${d.title} (${d.due_at})`, d.locale ?? 'es').catch(() => {});
      await t.query('UPDATE tasks SET reminded_at=now() WHERE id=$1', [d.id]);
    }
    // Aufgaben ohne Einwilligung werden nur in der App angezeigt
    await t.query(`UPDATE tasks SET reminded_at=now() WHERE remind_at <= now() AND reminded_at IS NULL`);
    return due.length;
  });
}

export async function expiringDocumentAlerts(): Promise<number> {
  return asSystem(async (t) => {
    const r = await t.query(`INSERT INTO alerts (org_id, plot_id, kind, severity, message, data)
      SELECT d.org_id, d.plot_id, 'document_expiring', 'warning', d.requirement_code || ' vence el ' || d.expires_at, jsonb_build_object('document_id', d.id, 'farmer_id', d.farmer_id)
      FROM legal_documents d WHERE d.expires_at BETWEEN current_date AND current_date + 30 AND d.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.kind='document_expiring' AND a.data->>'document_id' = d.id::text)`);
    return r.rowCount ?? 0;
  });
}

export function startScheduler(log: FastifyBaseLogger) {
  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try { await fn(); } catch (e) { log.warn({ err: e }, `scheduler ${name}`); } finally { running = false; }
    }, ms).unref();
  };
  every(5_000, 'legality', runLegalityJobs);
  every(60_000, 'dds', pollDds);
  every(5 * 60_000, 'reminders', sendReminders);
  every(6 * 3600_000, 'expiring', expiringDocumentAlerts);
}
