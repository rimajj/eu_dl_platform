// Öffentliche Käuferseite eines Lots – nur mit aktiver Freigabe (share_grants.scope = public_lot_page) der Kooperative.
// Zeigt keine Personendaten, nur Parzellencodes, Flächen, Prüfstatus und vereinfachte Geometrie.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { asSystem } from '../db.js';
import { HttpError } from '../http.js';
import { loadLotBundle } from '../services/lots.js';

export async function publicRoutes(app: FastifyInstance) {
  app.get('/public/lots/:token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { token } = z.object({ token: z.string().min(10).max(64) }).parse(req.params);
    return asSystem(async (t) => {
      const g = (await t.query(`SELECT g.lot_id, o.name org_name, o.region FROM share_grants g JOIN organizations o ON o.id = g.from_org_id
        WHERE g.public_token=$1 AND g.scope='public_lot_page' AND g.revoked_at IS NULL`, [token])).rows[0];
      if (!g) throw new HttpError(404, 'not_found');
      const b = await loadLotBundle(t, g.lot_id, { anonymize: true });
      const dds = (await t.query(`SELECT reference_number, status FROM dds WHERE lot_id=$1 AND status='AVAILABLE' ORDER BY created_at DESC LIMIT 1`, [g.lot_id])).rows[0];
      return {
        cooperative: g.org_name, region: g.region, lot: { code: b!.lot.code, description: b!.lot.description, weightKg: b!.lot.weight_kg, product: b!.lot.product },
        ddsReference: dds?.reference_number ?? null,
        risk: b!.risk.conclusion,
        plots: b!.plots.map((p) => ({ code: p.plotCode, areaHa: Number(p.areaHa.toFixed(2)), deforestation: p.deforestation, legality: p.legality })),
        // Geometrie auf 4 Nachkommastellen (~10 m) vergröbert
        geojson: { ...b!.geojson, features: b!.geojson.features.map((f) => ({ ...f, properties: { Area: (f.properties as { Area: number }).Area }, geometry: JSON.parse(JSON.stringify(f.geometry), (_k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)) })) },
      };
    });
  });
}
