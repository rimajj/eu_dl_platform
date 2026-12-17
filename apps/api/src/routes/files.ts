// Fortsetzbarer Datei-Upload (Fotos, Dokumente, Unterschriften).
// Ablauf: POST /files (Metadaten) → PATCH /files/:id mit Header Upload-Offset und Rohdaten (beliebig viele Teile)
// → bei vollständiger Größe wird SHA-256 berechnet und die Datei unveränderbar.
// Bei Verbindungsabbruch fragt der Client HEAD /files/:id (Header Upload-Offset) und macht dort weiter.
import type { FastifyInstance } from 'fastify';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { authenticate } from '../auth/routes.js';
import { HttpError, tx } from '../http.js';
import { can } from '../rbac.js';

const ALLOWED = /^(image\/(jpeg|png|webp)|application\/pdf)$/;

const Init = z.object({
  id: z.string().uuid(),
  kind: z.enum(['photo', 'document', 'signature']).default('photo'),
  mime: z.string().regex(ALLOWED),
  size: z.number().int().positive(),
  lat: z.number().min(-90).max(90).nullish(),
  lon: z.number().min(-180).max(180).nullish(),
  accuracyM: z.number().nullish(),
  takenAt: z.string().nullish(),
});

function filePath(orgId: string, id: string) {
  return path.resolve(config.storageDir, orgId, id);
}

async function sha256File(p: string): Promise<string> {
  const h = createHash('sha256');
  await new Promise<void>((res, rej) => createReadStream(p).on('data', (d) => h.update(d)).on('end', () => res()).on('error', rej));
  return h.digest('hex');
}

export async function fileRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/offset+octet-stream', { parseAs: 'buffer', bodyLimit: config.maxUploadBytes }, (_req, body, done) => done(null, body));

  app.post('/files', async (req) => {
    const a = (req.auth = await authenticate(req));
    if (!can(a.roles, 'farm.write') && !can(a.roles, 'plot.write') && !can(a.roles, 'legal.write')) throw new HttpError(403, 'forbidden');
    const b = Init.parse(req.body);
    if (b.size > config.maxUploadBytes) throw new HttpError(413, 'too_large');
    return tx(a, async (t) => {
      const ex = (await t.query('SELECT received_bytes, complete FROM files WHERE id=$1', [b.id])).rows[0];
      if (ex) return { id: b.id, offset: Number(ex.received_bytes), complete: ex.complete };
      await mkdir(path.dirname(filePath(a.orgId, b.id)), { recursive: true });
      await t.query(`INSERT INTO files (id, org_id, kind, mime, size, storage_key, lat, lon, accuracy_m, taken_at, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [b.id, a.orgId, b.kind, b.mime, b.size, `${a.orgId}/${b.id}`, b.lat ?? null, b.lon ?? null, b.accuracyM ?? null, b.takenAt ?? null, a.userId]);
      return { id: b.id, offset: 0, complete: false };
    });
  });

  app.head('/files/:id', async (req, reply) => {
    const a = (req.auth = await authenticate(req));
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const f = await tx(a, async (t) => (await t.query('SELECT received_bytes, size, complete FROM files WHERE id=$1', [id])).rows[0]);
    if (!f) throw new HttpError(404, 'not_found');
    reply.header('Upload-Offset', String(f.received_bytes)).header('Upload-Length', String(f.size)).header('Upload-Complete', String(f.complete));
    return reply.send();
  });

  app.patch('/files/:id', async (req) => {
    const a = (req.auth = await authenticate(req));
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const offset = Number(req.headers['upload-offset']);
    const chunk = req.body as Buffer;
    if (!Buffer.isBuffer(chunk)) throw new HttpError(415, 'use application/offset+octet-stream');
    return tx(a, async (t) => {
      const f = (await t.query('SELECT org_id, received_bytes, size, complete FROM files WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!f) throw new HttpError(404, 'not_found');
      if (f.complete) return { offset: Number(f.size), complete: true };
      if (offset !== Number(f.received_bytes)) throw new HttpError(409, 'offset_mismatch', { expected: Number(f.received_bytes) });
      if (offset + chunk.length > Number(f.size)) throw new HttpError(400, 'exceeds_size');
      const p = filePath(f.org_id, id);
      await new Promise<void>((res, rej) => { const w = createWriteStream(p, { flags: offset === 0 ? 'w' : 'a' }); w.on('error', rej); w.end(chunk, () => res()); });
      const received = offset + chunk.length;
      const complete = received === Number(f.size);
      const sha = complete ? await sha256File(p) : null;
      if (complete && (await stat(p)).size !== Number(f.size)) throw new HttpError(500, 'size_mismatch');
      await t.query('UPDATE files SET received_bytes=$2, complete=$3, sha256=$4 WHERE id=$1', [id, received, complete, sha]);
      return { offset: received, complete, sha256: sha };
    });
  });

  app.get('/files/:id', async (req, reply) => {
    const a = (req.auth = await authenticate(req));
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const f = await tx(a, async (t) => (await t.query('SELECT org_id, mime, complete, sha256 FROM files WHERE id=$1', [id])).rows[0]);
    if (!f || !f.complete) throw new HttpError(404, 'not_found');
    reply.header('Content-Type', f.mime).header('ETag', f.sha256).header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(createReadStream(filePath(f.org_id, id)));
  });
}
