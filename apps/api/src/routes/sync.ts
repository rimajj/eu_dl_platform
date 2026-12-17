import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SyncMutation, SyncPushResult } from '@chacra/shared';
import { authenticate } from '../auth/routes.js';
import { tx } from '../http.js';
import { applyMutation, pull } from '../services/sync.js';
import { revalidatePlots } from '../services/validation.js';

const Mutation = z.object({
  mutationId: z.string().uuid(),
  entity: z.string(),
  entityId: z.string().uuid(),
  op: z.enum(['upsert', 'delete']),
  baseVersion: z.number().int().min(0),
  data: z.record(z.unknown()),
  clientTs: z.string(),
});

export async function syncRoutes(app: FastifyInstance) {
  /**
   * Nimmt bis zu 200 Änderungen an. Jede Änderung läuft in einem eigenen Savepoint:
   * ein fehlerhafter Datensatz blockiert nicht den Rest der Warteschlange.
   */
  app.post('/sync/push', { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    const a = (req.auth = await authenticate(req));
    const body = z.object({ deviceId: z.string().max(100).optional(), mutations: z.array(Mutation).max(200) }).parse(req.body);
    const out: SyncPushResult = { applied: [], duplicates: [], conflicts: [], rejected: [] };
    const touchedPlots = new Set<string>();
    await tx(a, async (t) => {
      for (const m of body.mutations) {
        await t.query('SAVEPOINT m');
        try {
          const entity = await applyMutation(t, a, m as SyncMutation, body.deviceId ?? null, out);
          if (entity === 'plots') touchedPlots.add(m.entityId);
          await t.query('RELEASE SAVEPOINT m');
        } catch (e) {
          await t.query('ROLLBACK TO SAVEPOINT m');
          out.rejected.push({ mutationId: m.mutationId, reason: (e as Error).message.slice(0, 300) });
        }
      }
      if (touchedPlots.size) await revalidatePlots(t, [...touchedPlots]);
    });
    return out;
  });

  app.get('/sync/pull', async (req) => {
    const a = (req.auth = await authenticate(req));
    const q = z.object({ since: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(2000).default(500) }).parse(req.query);
    return tx(a, (t) => pull(t, a, q.since, q.limit));
  });
}
