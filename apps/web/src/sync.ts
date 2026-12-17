// Synchronisation: Warteschlange schicken (in Paketen, Wiederaufnahme nach Abbruch), dann Änderungen holen.
// Dateien werden in 256-KB-Teilen hochgeladen; nach einem Abbruch wird beim letzten bestätigten Byte fortgesetzt.
import { SYNC_ENTITIES, type SyncPushResult, type SyncEntity } from '@chacra/shared';
import { api, currentSession } from './api';
import { db, getMeta, setMeta, table, uuid } from './db';

const BATCH = 50;
const CHUNK = 256 * 1024;
let running: Promise<SyncReport> | null = null;
const listeners = new Set<(s: SyncState) => void>();

export interface SyncState { running: boolean; pending: number; files: number; lastSync: string | null; lastError: string | null; online: boolean }
export interface SyncReport { pushed: number; pulled: number; conflicts: number; rejected: number; files: number }

export async function state(): Promise<SyncState> {
  return {
    running: Boolean(running),
    pending: await db.outbox.where('status').equals('pending').count(),
    files: await db.files.where('status').anyOf('pending', 'uploading', 'error').count(),
    lastSync: await getMeta<string | null>('lastSync', null),
    lastError: await getMeta<string | null>('lastError', null),
    online: navigator.onLine,
  };
}

export function subscribe(fn: (s: SyncState) => void) { listeners.add(fn); return () => listeners.delete(fn); }
async function emit() { const s = await state(); listeners.forEach((l) => l(s)); }

async function deviceId(): Promise<string> {
  let d = await getMeta<string | null>('deviceId', null);
  if (!d) { d = uuid(); await setMeta('deviceId', d); }
  return d;
}

async function push(report: SyncReport) {
  const device = await deviceId();
  for (;;) {
    const batch = await db.outbox.where('status').equals('pending').limit(BATCH).sortBy('seq');
    if (!batch.length) return;
    const res = await api<SyncPushResult>('/sync/push', { method: 'POST', json: { deviceId: device, mutations: batch.map(({ seq: _s, attempts: _a, status: _st, error: _e, ...m }) => m) } });
    const bySeq = new Map(batch.map((b) => [b.mutationId, b.seq!]));
    await db.transaction('rw', [db.outbox, db.notices, ...SYNC_ENTITIES.map((e) => table(e))], async () => {
      for (const a of res.applied) {
        await db.outbox.delete(bySeq.get(a.mutationId)!);
        const m = batch.find((b) => b.mutationId === a.mutationId)!;
        await table(m.entity).update(a.entityId, { version: a.version, _local: false });
      }
      for (const d of res.duplicates) await db.outbox.delete(bySeq.get(d)!);
      for (const r of res.rejected) {
        await db.outbox.update(bySeq.get(r.mutationId)!, { status: 'rejected', error: r.reason });
        await db.notices.add({ ts: new Date().toISOString(), kind: 'rejected', text: r.reason });
      }
      for (const c of res.conflicts) {
        await db.notices.add({ ts: new Date().toISOString(), kind: 'conflict', text: `${c.fields.join(', ')} (${c.resolution})`, entityId: c.entityId });
      }
    });
    report.pushed += res.applied.length;
    report.conflicts += res.conflicts.length;
    report.rejected += res.rejected.length;
    await emit();
  }
}

async function pull(report: SyncReport) {
  let since = await getMeta<number>('cursor', 0);
  for (let i = 0; i < 1000; i++) {
    const r = await api<{ changes: Partial<Record<SyncEntity, Record<string, unknown>[]>>; cursor: number; hasMore: boolean }>(`/sync/pull?since=${since}&limit=500`);
    // Lokale, noch nicht gesendete Änderungen nicht überschreiben
    const pendingIds = new Set((await db.outbox.where('status').equals('pending').toArray()).map((o) => o.entityId));
    await db.transaction('rw', SYNC_ENTITIES.map((e) => table(e)), async () => {
      for (const [entity, rows] of Object.entries(r.changes)) {
        const t = table(entity as SyncEntity);
        for (const row of rows ?? []) {
          if (pendingIds.has(row.id as string)) continue;
          await t.put(row as never);
          report.pulled++;
        }
      }
    });
    const done = r.cursor === since;
    since = r.cursor;
    await setMeta('cursor', since);
    if (!r.hasMore || done) break;
  }
}

async function uploadFiles(report: SyncReport) {
  const files = await db.files.where('status').anyOf('pending', 'uploading', 'error').toArray();
  for (const f of files) {
    try {
      await db.files.update(f.id, { status: 'uploading' });
      const init = await api<{ offset: number; complete: boolean }>('/files', { method: 'POST', json: { id: f.id, kind: f.kind, mime: f.mime, size: f.blob.size, lat: f.lat, lon: f.lon, accuracyM: f.accuracyM, takenAt: f.takenAt } });
      let offset = init.offset;
      while (!init.complete && offset < f.blob.size) {
        const part = f.blob.slice(offset, offset + CHUNK);
        try {
          const r = await api<{ offset: number }>(`/files/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': String(offset) }, body: part });
          offset = r.offset;
        } catch (e) {
          // Bei Abbruch: Server nach bestätigtem Stand fragen und dort weitermachen
          const h = await api<Response>(`/files/${f.id}`, { method: 'HEAD' }).catch(() => null);
          const o = Number(h?.headers.get('Upload-Offset'));
          if (!Number.isFinite(o) || o === offset) throw e;
          offset = o;
        }
        await db.files.update(f.id, { offset });
      }
      if (f.link?.kind === 'plot_photo') await api(`/plots/${f.link.plotId}/photos`, { method: 'POST', json: { fileId: f.id, caption: f.link.caption } });
      await db.files.update(f.id, { status: 'done', offset: f.blob.size });
      report.files++;
    } catch (e) {
      await db.files.update(f.id, { status: 'error', error: String((e as Error).message) });
    }
    await emit();
  }
}

export function syncNow(): Promise<SyncReport> {
  if (running) return running;
  running = (async () => {
    const report: SyncReport = { pushed: 0, pulled: 0, conflicts: 0, rejected: 0, files: 0 };
    if (!currentSession()) return report;
    try {
      await emit();
      await uploadFiles(report); // zuerst Dateien, damit Verweise (Unterschrift, Fotos) gültig sind
      await push(report);
      await pull(report);
      await setMeta('lastSync', new Date().toISOString());
      await setMeta('lastError', null);
    } catch (e) {
      await setMeta('lastError', (e as Error).message);
    } finally {
      running = null;
      await emit();
    }
    return report;
  })();
  return running;
}

/** Automatisch: bei Netzrückkehr, beim Start und alle 2 Minuten */
export function startAutoSync() {
  window.addEventListener('online', () => void syncNow());
  window.addEventListener('offline', () => void emit());
  setInterval(() => { if (navigator.onLine) void syncNow(); }, 120_000);
  if (navigator.onLine) void syncNow();
}

export async function addFile(blob: Blob, kind: 'photo' | 'document' | 'signature', meta: { lat?: number | null; lon?: number | null; accuracyM?: number | null; link?: { kind: 'plot_photo'; plotId: string; caption?: string } } = {}): Promise<string> {
  const id = uuid();
  await db.files.add({ id, blob, mime: blob.type || 'image/jpeg', kind, lat: meta.lat ?? null, lon: meta.lon ?? null, accuracyM: meta.accuracyM ?? null, takenAt: new Date().toISOString(), offset: 0, status: 'pending', link: meta.link });
  await emit();
  return id;
}
