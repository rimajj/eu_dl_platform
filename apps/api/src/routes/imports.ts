import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SyncPushResult } from '@chacra/shared';
import { guard, tx } from '../http.js';
import { parseImport, TEMPLATE_CSV, type ImportRecord } from '../services/importers.js';
import { applyMutation } from '../services/sync.js';
import { revalidatePlots } from '../services/validation.js';
import { blindIndex } from '../crypto.js';

const Upload = z.object({
  filename: z.string().min(1).max(200),
  contentBase64: z.string().min(1),
  profile: z.enum(['auto', 'template', 'kobo', 'dimitra', 'ppa', 'geo']).default('auto'),
});

export async function importRoutes(app: FastifyInstance) {
  app.get('/imports/template.csv', async (_req, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="plantilla_parcelas.csv"');
    return TEMPLATE_CSV;
  });

  /** Vorschau: liest die Datei und zeigt jede Zeile mit Prüfergebnis, ohne zu speichern. */
  app.post('/imports/preview', { bodyLimit: 30 * 1024 * 1024 }, async (req) => {
    await guard(req, 'import.run');
    const b = Upload.parse(req.body);
    const records = await parseImport(b.filename, Buffer.from(b.contentBase64, 'base64'), b.profile);
    return { count: records.length, withErrors: records.filter((r) => r.issues.some((i) => i.severity === 'error')).length, records };
  });

  /** Übernimmt Datensätze (aus der Vorschau). Bauern werden über Code oder DNI zugeordnet oder neu angelegt. */
  app.post('/imports/commit', { bodyLimit: 30 * 1024 * 1024 }, async (req) => {
    const a = await guard(req, 'import.run');
    const { records, skipErrors } = z.object({ records: z.array(z.any()).max(20000), skipErrors: z.boolean().default(true) }).parse(req.body) as { records: ImportRecord[]; skipErrors: boolean };
    const now = new Date().toISOString();
    const out: SyncPushResult = { applied: [], duplicates: [], conflicts: [], rejected: [] };
    let farmersCreated = 0, plotsCreated = 0, skipped = 0;
    const plotIds: string[] = [];
    await tx(a, async (t) => {
      const villages = new Map<string, string>((await t.query('SELECT id, lower(name) n FROM villages')).rows.map((r) => [r.n, r.id]));
      let counter = Number((await t.query('SELECT count(*) c FROM plots')).rows[0].c);
      for (const r of records) {
        if (skipErrors && r.issues?.some((i) => i.severity === 'error')) { skipped++; continue; }
        let farmerId: string | undefined;
        if (r.farmer.code) farmerId = (await t.query('SELECT id FROM farmers WHERE code=$1', [r.farmer.code])).rows[0]?.id;
        if (!farmerId && r.farmer.dni) farmerId = (await t.query('SELECT id FROM farmers WHERE dni_hash=$1', [blindIndex(r.farmer.dni)])).rows[0]?.id;
        if (!farmerId) {
          farmerId = randomUUID();
          let villageId = r.farmer.village ? villages.get(r.farmer.village.toLowerCase()) : undefined;
          if (r.farmer.village && !villageId) {
            villageId = (await t.query('INSERT INTO villages (org_id, name) VALUES ($1,$2) RETURNING id', [a.orgId, r.farmer.village])).rows[0].id;
            villages.set(r.farmer.village.toLowerCase(), villageId!);
          }
          await applyMutation(t, a, { mutationId: randomUUID(), entity: 'farmers', entityId: farmerId, op: 'upsert', baseVersion: 0, clientTs: now, data: {
            code: r.farmer.code ?? `IMP-${farmerId.slice(0, 8)}`, first_name: r.farmer.first_name || '?', last_name: r.farmer.last_name || '?',
            dni: r.farmer.dni ?? null, phone: r.farmer.phone ?? null, village_id: villageId ?? null, ppa_code: r.farmer.ppa_code ?? null,
          } }, 'import', out);
          farmersCreated++;
        }
        const plotId = randomUUID();
        counter++;
        await applyMutation(t, a, { mutationId: randomUUID(), entity: 'plots', entityId: plotId, op: 'upsert', baseVersion: 0, clientTs: now, data: {
          farmer_id: farmerId, code: r.plot.code ?? `PAR-${String(counter).padStart(5, '0')}`, crop: r.plot.crop ?? 'coffee',
          declared_area_ha: r.plot.declared_area_ha ?? null, geometry: r.plot.geometry ?? null, raw_coordinates: r.plot.raw_coordinates ?? null,
          planting_year: r.plot.planting_year ?? null, expected_yield_kg: r.plot.expected_yield_kg ?? null, accuracy_m: r.plot.accuracy_m ?? null,
          geom_source: r.plot.geom_source ?? 'import',
        } }, 'import', out);
        plotIds.push(plotId);
        plotsCreated++;
      }
      await revalidatePlots(t, plotIds);
    });
    return { farmersCreated, plotsCreated, skipped, rejected: out.rejected };
  });
}
