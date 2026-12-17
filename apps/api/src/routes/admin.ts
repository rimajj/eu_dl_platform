// Verwaltung: Nutzer, Mitgliedschaften, Audit-Log, Komplettexport einer Kooperative, Abrechnung, Referenzgebiete.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PassThrough } from 'node:stream';
import { ROLES } from '@chacra/shared';
import { asSystem } from '../db.js';
import { guard, HttpError, tx } from '../http.js';
import { blindIndex, encryptField, hashPassword, decryptField } from '../crypto.js';
import { normalizePhone } from '../auth/routes.js';
import { config } from '../config.js';
import { ENTITIES } from '../services/entities.js';

export async function adminRoutes(app: FastifyInstance) {
  app.get('/org', async (req) => {
    const a = await guard(req, 'farmer.read').catch(() => guard(req, 'lot.read'));
    return asSystem(async (t) => (await t.query('SELECT id, type, name, ruc, eori, country, region, sme_size, billing_enabled, settings, synthetic FROM organizations WHERE id=$1', [a.orgId])).rows[0]);
  });

  app.get('/organizations', async (req) => {
    await guard(req, 'share.write').catch(() => guard(req, 'dds.read'));
    return asSystem(async (t) => (await t.query(`SELECT id, type, name, country FROM organizations WHERE type IN ('exporter','importer','cooperative') ORDER BY name`)).rows);
  });

  app.get('/users', async (req) => {
    const a = await guard(req, 'org.admin');
    return asSystem(async (t) => (await t.query(`SELECT u.id, u.email, u.display_name, u.locale, u.disabled, u.phone_enc, array_agg(m.role) roles, max(m.farmer_id::text) farmer_id
      FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.org_id = $1 GROUP BY u.id ORDER BY u.display_name`, [a.orgId])).rows
      .map(({ phone_enc, ...u }) => ({ ...u, phone: decryptField(phone_enc) })));
  });

  app.post('/users', async (req) => {
    const a = await guard(req, 'org.admin');
    const b = z.object({
      displayName: z.string().min(2), email: z.string().email().optional(), phone: z.string().optional(), password: z.string().min(10).optional(),
      role: z.enum(ROLES), farmerId: z.string().uuid().optional(), locale: z.enum(['es', 'en', 'de', 'qu']).default('es'),
    }).parse(req.body);
    if (b.role === 'platform_admin') throw new HttpError(403, 'forbidden');
    if (!b.email && !b.phone) throw new HttpError(400, 'email_or_phone_required');
    return asSystem(async (t) => {
      const phone = b.phone ? normalizePhone(b.phone) : null;
      const existing = (await t.query('SELECT id FROM users WHERE (email IS NOT NULL AND lower(email)=lower($1)) OR (phone_hash IS NOT NULL AND phone_hash=$2)', [b.email ?? null, blindIndex(phone)])).rows[0];
      const id = existing?.id ?? (await t.query('INSERT INTO users (email, phone_enc, phone_hash, password_hash, display_name, locale) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [b.email ?? null, encryptField(phone), blindIndex(phone), b.password ? await hashPassword(b.password) : null, b.displayName, b.locale])).rows[0].id;
      await t.query('INSERT INTO memberships (user_id, org_id, role, farmer_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, a.orgId, b.role, b.farmerId ?? null]);
      return { id };
    }, a.userId);
  });

  app.post('/users/:id/disable', async (req) => {
    const a = await guard(req, 'org.admin');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return asSystem(async (t) => {
      const m = await t.query('SELECT 1 FROM memberships WHERE user_id=$1 AND org_id=$2', [id, a.orgId]);
      if (!m.rowCount) throw new HttpError(404, 'not_found');
      await t.query('UPDATE users SET disabled=true WHERE id=$1', [id]);
      await t.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
      return { ok: true };
    }, a.userId);
  });

  app.get('/audit', async (req) => {
    const a = await guard(req, 'audit.read');
    const q = z.object({ table: z.string().optional(), rowId: z.string().optional(), before: z.coerce.number().optional(), limit: z.coerce.number().max(500).default(100) }).parse(req.query);
    return asSystem(async (t) => (await t.query(`SELECT l.id, l.ts, l.table_name, l.row_id, l.op, l.diff, encode(l.hash,'hex') hash, u.display_name actor
      FROM audit_log l LEFT JOIN users u ON u.id = l.actor_user_id
      WHERE l.org_id = $1 AND ($2::text IS NULL OR l.table_name = $2) AND ($3::text IS NULL OR l.row_id = $3) AND ($4::bigint IS NULL OR l.id < $4)
      ORDER BY l.id DESC LIMIT $5`, [a.orgId, q.table ?? null, q.rowId ?? null, q.before ?? null, q.limit])).rows);
  });

  app.get('/audit/verify', async (req) => {
    await guard(req, 'audit.read');
    return asSystem(async (t) => {
      const broken = (await t.query('SELECT audit_verify() AS id')).rows[0].id;
      const n = (await t.query('SELECT count(*)::int n FROM audit_log')).rows[0].n;
      return { entries: n, intact: broken == null, firstBrokenId: broken };
    });
  });

  /**
   * Komplettexport aller Daten der Kooperative (Datenportabilität, DSGVO Art. 20 / Ley 29733).
   * Als NDJSON-Stream: eine Zeile pro Datensatz {table, row}. Dateien werden als Metadaten (sha256) exportiert.
   */
  app.get('/export/full', async (req, reply) => {
    const a = await guard(req, 'export.full');
    const tables = ['organizations', 'villages', ...Object.keys(ENTITIES), 'plot_geometries', 'plot_issues', 'plot_photos', 'files', 'deforestation_checks', 'review_cases', 'alerts', 'process_steps', 'lots', 'trace_links', 'dds', 'dds_references', 'share_grants', 'surveys', 'account_entries', 'plot_legality', 'farmer_legality', 'audit_log'];
    const out = new PassThrough();
    reply.header('Content-Type', 'application/x-ndjson').header('Content-Disposition', `attachment; filename="export_${a.orgId}_${new Date().toISOString().slice(0, 10)}.ndjson"`);
    (async () => {
      try {
        await tx(a, async (t) => {
          for (const tb of [...new Set(tables)]) {
            const where = tb === 'organizations' ? 'id = $1' : tb === 'plot_geometries' ? 'plot_id IN (SELECT id FROM plots WHERE org_id = $1)'
              : tb === 'share_grants' ? 'from_org_id = $1' : tb === 'surveys' || tb === 'audit_log' ? 'org_id = $1' : 'org_id = $1';
            const geomCol = tb === 'plots' || tb === 'villages' || tb === 'plot_geometries' ? ', ST_AsGeoJSON(geom, 9)::json AS geometry' : '';
            const auditFix = tb === 'audit_log' ? ", encode(hash,'hex') AS hash_hex, encode(prev_hash,'hex') AS prev_hash_hex" : '';
            const rows = tb === 'audit_log'
              ? await asSystem((s) => s.query(`SELECT id, ts, actor_user_id, table_name, row_id, op, diff ${auditFix} FROM audit_log WHERE org_id = $1 ORDER BY id`, [a.orgId]))
              : await t.query(`SELECT * ${geomCol} FROM ${tb} WHERE ${where}`, [a.orgId]);
            for (const r of rows.rows) {
              delete r.geom;
              if (tb === 'farmers') { r.dni = decryptField(r.dni_enc); r.phone = decryptField(r.phone_enc); delete r.dni_enc; delete r.phone_enc; delete r.dni_hash; }
              out.write(JSON.stringify({ table: tb, row: r }) + '\n');
            }
          }
        });
      } catch (e) {
        out.write(JSON.stringify({ error: (e as Error).message }) + '\n');
      }
      out.end();
    })();
    return reply.send(out);
  });

  app.get('/billing', async (req) => {
    const a = await guard(req, 'org.admin');
    return asSystem(async (t) => ({
      enabled: config.billing.enabled,
      perDdsEur: config.billing.perDdsEur,
      events: (await t.query('SELECT * FROM billing_events WHERE payer_org_id=$1 ORDER BY created_at DESC LIMIT 500', [a.orgId])).rows,
      openAmountEur: Number((await t.query('SELECT coalesce(sum(amount_eur),0) s FROM billing_events WHERE payer_org_id=$1 AND invoiced_at IS NULL', [a.orgId])).rows[0].s),
    }));
  });

  /** Referenzgebiete (SERNANP, GEOSERFOR …) als GeoJSON hochladen – nur Plattform-Admin */
  app.post('/reference-areas', { bodyLimit: 200 * 1024 * 1024 }, async (req) => {
    const a = await guard(req, 'org.admin');
    if (!a.roles.includes('platform_admin')) throw new HttpError(403, 'platform_admin_only');
    const b = z.object({ kind: z.string(), source: z.string(), sourceDate: z.string().optional(), nameProperty: z.string().default('nombre'), replace: z.boolean().default(false), geojson: z.any() }).parse(req.body);
    return asSystem(async (t) => {
      if (b.replace) {
        await t.query("SELECT set_config('app.retention_purge','on', true)");
        await t.query('DELETE FROM reference_areas WHERE kind=$1 AND source=$2', [b.kind, b.source]);
      }
      let n = 0;
      for (const f of b.geojson.features ?? []) {
        if (!f.geometry || !/Polygon/.test(f.geometry.type)) continue;
        await t.query(`INSERT INTO reference_areas (kind, name, category, source, source_date, geom) VALUES ($1,$2,$3,$4,$5, ST_Multi(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($6),4326))))`,
          [b.kind, String(f.properties?.[b.nameProperty] ?? f.properties?.name ?? '?'), f.properties?.categoria ?? null, b.source, b.sourceDate ?? null, JSON.stringify(f.geometry)]);
        n++;
      }
      return { inserted: n };
    }, a.userId);
  });
}
