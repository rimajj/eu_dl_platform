// Lokale Datenbank (IndexedDB über Dexie). Alles, was im Feld erfasst wird, landet zuerst hier.
import Dexie, { type Table } from 'dexie';
import type { SyncEntity } from '@chacra/shared';

export interface Row { id: string; version?: number; rev?: number; deleted_at?: string | null; [k: string]: unknown }

export interface OutboxItem {
  mutationId: string;
  entity: SyncEntity;
  entityId: string;
  op: 'upsert' | 'delete';
  baseVersion: number;
  data: Record<string, unknown>;
  clientTs: string;
  attempts: number;
  status: 'pending' | 'rejected';
  error?: string;
  seq?: number;
}

export interface LocalFile {
  id: string;
  blob: Blob;
  mime: string;
  kind: 'photo' | 'document' | 'signature';
  lat?: number | null; lon?: number | null; accuracyM?: number | null; takenAt?: string;
  offset: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
  /** nach Upload ausführen, z. B. Foto einer Parzelle zuordnen */
  link?: { kind: 'plot_photo'; plotId: string; caption?: string };
}

export interface Meta { key: string; value: unknown }

class ChacraDB extends Dexie {
  farmers!: Table<Row, string>;
  plots!: Table<Row, string>;
  consents!: Table<Row, string>;
  legal_documents!: Table<Row, string>;
  receptions!: Table<Row, string>;
  fieldbook_entries!: Table<Row, string>;
  harvests!: Table<Row, string>;
  tasks!: Table<Row, string>;
  survey_responses!: Table<Row, string>;
  review_events!: Table<Row, string>;
  outbox!: Table<OutboxItem, number>;
  files!: Table<LocalFile, string>;
  meta!: Table<Meta, string>;
  notices!: Table<{ id?: number; ts: string; kind: string; text: string; entityId?: string }, number>;

  constructor(name = 'chacra') {
    super(name);
    this.version(1).stores({
      farmers: 'id, code, last_name, rev',
      plots: 'id, farmer_id, code, rev',
      consents: 'id, farmer_id, purpose',
      legal_documents: 'id, plot_id, farmer_id',
      receptions: 'id, farmer_id',
      fieldbook_entries: 'id, plot_id, date',
      harvests: 'id, plot_id',
      tasks: 'id, farmer_id, plot_id, due_at',
      survey_responses: 'id, survey_id',
      review_events: 'id, case_id',
      outbox: '++seq, mutationId, entity, entityId, status',
      files: 'id, status',
      meta: 'key',
      notices: '++id, ts',
    });
  }
}

export const db = new ChacraDB();

export function table(entity: SyncEntity): Table<Row, string> {
  return (db as unknown as Record<string, Table<Row, string>>)[entity];
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const m = await db.meta.get(key);
  return (m?.value as T) ?? fallback;
}
export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value });
}

export function uuid(): string {
  return crypto.randomUUID();
}

/**
 * Lokale Änderung: sofort in IndexedDB übernehmen und in die Warteschlange stellen.
 * Funktioniert ohne Netz. Die Synchronisation schickt die Warteschlange, sobald Netz da ist.
 */
export async function save(entity: SyncEntity, id: string, data: Record<string, unknown>, op: 'upsert' | 'delete' = 'upsert', localOnly: Record<string, unknown> = {}) {
  const t = table(entity);
  await db.transaction('rw', t, db.outbox, async () => {
    const cur = await t.get(id);
    const baseVersion = (cur?.version as number | undefined) ?? 0;
    if (op === 'delete') await t.update(id, { deleted_at: new Date().toISOString() });
    else await t.put({ ...(cur ?? {}), ...data, ...localOnly, id, _local: true }); // localOnly: berechnete Felder, die der Server selbst setzt
    await db.outbox.add({ mutationId: uuid(), entity, entityId: id, op, baseVersion, data, clientTs: new Date().toISOString(), attempts: 0, status: 'pending' });
  });
}
