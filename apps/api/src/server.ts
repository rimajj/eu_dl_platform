import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { config } from './config.js';
import { HttpError } from './http.js';
import { authRoutes } from './auth/routes.js';
import { syncRoutes } from './routes/sync.js';
import { fileRoutes } from './routes/files.js';
import { registerRoutes } from './routes/register.js';
import { importRoutes } from './routes/imports.js';
import { checkRoutes } from './routes/checks.js';
import { legalityRoutes } from './routes/legality.js';
import { traceRoutes } from './routes/trace.js';
import { ddsRoutes } from './routes/dds.js';
import { farmRoutes } from './routes/farm.js';
import { adminRoutes } from './routes/admin.js';
import { publicRoutes } from './routes/public.js';
import { pool } from './db.js';

export async function buildServer(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? { level: config.logLevel }, bodyLimit: 2 * 1024 * 1024, trustProxy: true });
  await app.register(cors, { origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(','), exposedHeaders: ['Upload-Offset', 'Upload-Length', 'Upload-Complete'] });
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, details: err.details });
    if (err instanceof ZodError) return reply.status(400).send({ error: 'validation', details: err.issues });
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.code ?? 'bad_request', message: e.message });
    if (e.code === 'P0001') return reply.status(409).send({ error: 'immutable', message: e.message });
    if (e.code === '23505') return reply.status(409).send({ error: 'duplicate', message: e.message });
    if (e.code === '23514' || e.code === '23503' || e.code === '22P02') return reply.status(400).send({ error: 'constraint', message: e.message });
    req.log.error(err);
    return reply.status(500).send({ error: 'internal' });
  });

  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true, traces: config.tracesMode, otp: config.otpAdapter };
  });

  await app.register(async (api) => {
    await authRoutes(api);
    await syncRoutes(api);
    await fileRoutes(api);
    await registerRoutes(api);
    await importRoutes(api);
    await checkRoutes(api);
    await legalityRoutes(api);
    await traceRoutes(api);
    await ddsRoutes(api);
    await farmRoutes(api);
    await adminRoutes(api);
    await publicRoutes(api);
  }, { prefix: '/api' });

  if (config.webDist) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api') ? reply.status(404).send({ error: 'not_found' }) : reply.sendFile('index.html')));
  }
  return app;
}
