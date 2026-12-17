// Lesende Sichten auf das Register (Listen mit Status, Detail einer Parzelle, Fehlerlisten).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { guard, HttpError, isOnlyFarmer, tx } from '../http.js';
import { can } from '../rbac.js';
import { decryptField, maskDni } from '../crypto.js';
import { revalidateOrg } from '../services/validation.js';

export async function registerRoutes(app: FastifyInstance) {
  app.get('/villages', async (req) => {
    const a = await guard(req, 'farmer.read');
    return tx(a, async (t) => (await t.query('SELECT id, name, district, province, region, ST_X(geom) lon, ST_Y(geom) lat FROM villages ORDER BY name')).rows);
  });

  app.get('/farmers', async (req) => {
    const a = await guard(req, 'farmer.read');
    const q = z.object({ q: z.string().optional(), dni: z.string().optional() }).parse(req.query);
    return tx(a, async (t) => {
      const params: unknown[] = [];
      let where = 'f.deleted_at IS NULL';
      if (isOnlyFarmer(a)) { params.push(a.farmerId); where += ` AND f.id = $${params.length}`; }
      if (q.q) { params.push(`%${q.q}%`); where += ` AND (f.first_name ILIKE $${params.length} OR f.last_name ILIKE $${params.length} OR f.code ILIKE $${params.length})`; }
      if (q.dni) {
        const { blindIndex } = await import('../crypto.js');
        params.push(blindIndex(q.dni)); where += ` AND f.dni_hash = $${params.length}`;
      }
      const rows = (await t.query(`SELECT f.id, f.code, f.first_name, f.last_name, f.dni_enc, v.name AS village, f.synthetic,
          count(p.id)::int AS plots, coalesce(sum(coalesce(p.measured_area_ha, p.declared_area_ha)),0)::float AS area_ha,
          count(*) FILTER (WHERE pi.dds_ready = false)::int AS plots_with_errors
        FROM farmers f LEFT JOIN villages v ON v.id = f.village_id
        LEFT JOIN plots p ON p.farmer_id = f.id AND p.deleted_at IS NULL
        LEFT JOIN plot_issues pi ON pi.plot_id = p.id
        WHERE ${where} GROUP BY f.id, v.name ORDER BY f.last_name, f.first_name`, params)).rows;
      const pii = can(a.roles, 'farmer.read_pii');
      return rows.map(({ dni_enc, ...r }) => ({ ...r, dni: pii ? decryptField(dni_enc) : maskDni(decryptField(dni_enc)) }));
    });
  });

  app.get('/plots', async (req) => {
    const a = await guard(req, 'plot.read');
    const q = z.object({ farmerId: z.string().uuid().optional(), status: z.string().optional(), bbox: z.string().optional() }).parse(req.query);
    return tx(a, async (t) => {
      const params: unknown[] = [];
      let where = 'p.deleted_at IS NULL';
      if (isOnlyFarmer(a)) { params.push(a.farmerId); where += ` AND p.farmer_id = $${params.length}`; }
      if (q.farmerId) { params.push(q.farmerId); where += ` AND p.farmer_id = $${params.length}`; }
      if (q.bbox) {
        const b = q.bbox.split(',').map(Number);
        if (b.length !== 4 || b.some((x) => !Number.isFinite(x))) throw new HttpError(400, 'bad_bbox');
        params.push(...b); where += ` AND p.geom && ST_MakeEnvelope($${params.length - 3}, $${params.length - 2}, $${params.length - 1}, $${params.length}, 4326)`;
      }
      const rows = (await t.query(`SELECT p.id, p.code, p.farmer_id, f.first_name || ' ' || f.last_name AS farmer, p.crop, p.declared_area_ha, p.measured_area_ha,
          GeometryType(p.geom) AS geom_type, ST_AsGeoJSON(p.geom, 7)::json AS geometry, p.planting_year, p.agroforestry, p.version,
          pi.issues, pi.dds_ready, dc.status AS deforestation, dc.created_at AS checked_at, lg.traffic AS legality
        FROM plots p JOIN farmers f ON f.id = p.farmer_id
        LEFT JOIN plot_issues pi ON pi.plot_id = p.id
        LEFT JOIN LATERAL (SELECT status, created_at FROM deforestation_checks d WHERE d.plot_id = p.id ORDER BY created_at DESC LIMIT 1) dc ON true
        LEFT JOIN plot_legality lg ON lg.plot_id = p.id
        WHERE ${where} ORDER BY p.code`, params)).rows;
      return q.status ? rows.filter((r) => r.deforestation === q.status || (q.status === 'errors' && r.dds_ready === false)) : rows;
    });
  });

  app.get('/plots/:id', async (req) => {
    const a = await guard(req, 'plot.read');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return tx(a, async (t) => {
      const p = (await t.query(`SELECT p.*, ST_AsGeoJSON(p.geom, 7)::json AS geometry, f.first_name || ' ' || f.last_name AS farmer, f.code AS farmer_code,
          pi.issues, pi.dds_ready, pi.plot_version AS issues_version
        FROM plots p JOIN farmers f ON f.id = p.farmer_id LEFT JOIN plot_issues pi ON pi.plot_id = p.id WHERE p.id = $1`, [id])).rows[0];
      if (!p || (isOnlyFarmer(a) && p.farmer_id !== a.farmerId)) throw new HttpError(404, 'not_found');
      delete p.geom;
      const checks = (await t.query('SELECT id, plot_version, status, confidence, motive, reasons, evidence, datasets, whisp_risk, provider, method_version, trigger, created_at FROM deforestation_checks WHERE plot_id=$1 ORDER BY created_at DESC', [id])).rows;
      const history = (await t.query('SELECT version, area_ha, source, created_at, ST_AsGeoJSON(geom, 7)::json AS geometry FROM plot_geometries WHERE plot_id=$1 ORDER BY version DESC', [id])).rows;
      const photos = (await t.query('SELECT f.id, f.lat, f.lon, f.taken_at, pp.caption FROM plot_photos pp JOIN files f ON f.id = pp.file_id WHERE pp.plot_id=$1', [id])).rows;
      const cases = (await t.query('SELECT * FROM review_cases WHERE plot_id=$1 ORDER BY opened_at DESC', [id])).rows;
      const areas = (await t.query(`SELECT r.kind, r.name, r.source, round((ST_Area(ST_Intersection(r.geom, p.geom)::geography))::numeric) AS overlap_m2
        FROM reference_areas r, plots p WHERE p.id = $1 AND p.geom IS NOT NULL AND ST_Intersects(r.geom, CASE WHEN GeometryType(p.geom) = 'POINT' THEN ST_Buffer(p.geom::geography, 50)::geometry ELSE p.geom END)`, [id])).rows;
      return { ...p, checks, history, photos, reviewCases: cases, referenceAreas: areas };
    });
  });

  app.post('/plots/:id/photos', async (req) => {
    const a = await guard(req, 'plot.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ fileId: z.string().uuid(), caption: z.string().max(300).optional() }).parse(req.body);
    return tx(a, async (t) => {
      await t.query('INSERT INTO plot_photos (plot_id, file_id, org_id, caption) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, b.fileId, a.orgId, b.caption ?? null]);
      return { ok: true };
    });
  });

  app.get('/issues', async (req) => {
    const a = await guard(req, 'plot.read');
    return tx(a, async (t) => (await t.query(`SELECT p.id, p.code, f.first_name || ' ' || f.last_name AS farmer, pi.issues
      FROM plot_issues pi JOIN plots p ON p.id = pi.plot_id JOIN farmers f ON f.id = p.farmer_id
      WHERE jsonb_array_length(pi.issues) > 0 AND p.deleted_at IS NULL ORDER BY pi.dds_ready, p.code`)).rows);
  });

  app.post('/issues/recompute', async (req) => {
    const a = await guard(req, 'org.admin');
    return tx(a, async (t) => ({ plots: await revalidateOrg(t, a.orgId) }));
  });

  app.get('/sync/conflicts', async (req) => {
    const a = await guard(req, 'plot.write');
    return tx(a, async (t) => (await t.query('SELECT * FROM sync_conflicts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 200')).rows);
  });

  app.post('/sync/conflicts/:id/resolve', async (req) => {
    const a = await guard(req, 'plot.write');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = z.object({ keep: z.enum(['server', 'client']) }).parse(req.body);
    return tx(a, async (t) => {
      const c = (await t.query('SELECT * FROM sync_conflicts WHERE id=$1 AND resolved_at IS NULL FOR UPDATE', [id])).rows[0];
      if (!c) throw new HttpError(404, 'not_found');
      if (b.keep === 'client' && c.entity === 'plots' && c.fields.includes('geometry')) {
        await t.query('UPDATE plots SET geom = ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), updated_by=$3 WHERE id=$1', [c.entity_id, JSON.stringify(c.client_data.geometry), a.userId]);
      }
      await t.query('UPDATE sync_conflicts SET resolved_at = now(), resolved_by = $2 WHERE id=$1', [id, a.userId]);
      return { ok: true };
    });
  });
}
