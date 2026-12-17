// Offline-Synchronisation.
// Push: idempotent (mutationId), Feld-genaues "last writer wins" nach Gerätezeit mit Konfliktprotokoll.
//       Geometrie-Konflikte werden nicht still überschrieben, sondern zur manuellen Klärung markiert.
// Pull: über die globale Revision (rev), seitenweise, mit Sicherheitsfenster gegen spät festgeschriebene Transaktionen.
import { SYNC_ENTITIES, type SyncEntity, type SyncMutation, type SyncPushResult } from '@chacra/shared';
import type { Tx } from '../db.js';
import type { AuthCtx } from '../auth/routes.js';
import { can } from '../rbac.js';
import { isOnlyFarmer } from '../http.js';
import { ENTITIES, type EntityDef } from './entities.js';

const GEOM_FIELDS = new Set(['geometry']);

function sqlValue(def: EntityDef, field: string, value: unknown, params: unknown[]): Record<string, string> {
  const f = def.fields[field];
  if (f.write) {
    const cols = f.write(value);
    const out: Record<string, string> = {};
    for (const [c, v] of Object.entries(cols)) { params.push(v); out[c] = `$${params.length}`; }
    return out;
  }
  const col = f.column ?? field;
  if (value === null || value === undefined) { return { [col]: 'NULL' }; }
  switch (f.kind) {
    case 'geom': params.push(JSON.stringify(value)); return { [col]: `ST_SetSRID(ST_GeomFromGeoJSON($${params.length}), 4326)` };
    case 'json': params.push(JSON.stringify(value)); return { [col]: `$${params.length}::jsonb` };
    case 'uuid[]': params.push(value); return { [col]: `$${params.length}::uuid[]` };
    case 'text[]': params.push(value); return { [col]: `$${params.length}::text[]` };
    default: params.push(value); return { [col]: `$${params.length}` };
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export async function applyMutation(t: Tx, a: AuthCtx, m: SyncMutation, deviceId: string | null, out: SyncPushResult): Promise<string | null> {
  const prior = await t.query('SELECT result FROM sync_mutations WHERE mutation_id = $1', [m.mutationId]);
  if (prior.rows[0]) { out.duplicates.push(m.mutationId); return null; }
  const reject = (reason: string) => { out.rejected.push({ mutationId: m.mutationId, reason }); return null; };

  if (!(SYNC_ENTITIES as readonly string[]).includes(m.entity)) return reject('unknown_entity');
  const def = ENTITIES[m.entity as SyncEntity];
  const farmerOnly = isOnlyFarmer(a);
  if (!can(a.roles, def.writeAction) && !(def.farmerWritable && farmerOnly)) return reject('forbidden');
  const unknown = Object.keys(m.data).filter((k) => !(k in def.fields));
  if (unknown.length) return reject(`unknown_fields:${unknown.join(',')}`);
  if (m.entity === 'review_events' && ['approve', 'reject'].includes(String(m.data.kind)) && !can(a.roles, 'review.decide')) return reject('forbidden_decision');

  // Bauern: nur eigene Datensätze
  if (farmerOnly) {
    if (def.plotField && m.data[def.plotField]) {
      const ok = await t.query('SELECT 1 FROM plots WHERE id=$1 AND farmer_id=$2', [m.data[def.plotField], a.farmerId]);
      if (!ok.rowCount) return reject('forbidden_plot');
    }
    if ('farmer_id' in def.fields) m.data.farmer_id = a.farmerId;
  }

  const cur = (await t.query(`SELECT ${def.select}, field_ts FROM ${def.table} WHERE id = $1 FOR UPDATE`, [m.entityId])).rows[0];
  const clientTs = new Date(m.clientTs).toISOString();

  if (farmerOnly && cur && 'farmer_id' in cur && cur.farmer_id !== a.farmerId) return reject('forbidden_record');

  let version: number;
  if (!cur) {
    if (m.op === 'delete') return reject('not_found');
    const missing = (def.required ?? []).filter((r) => m.data[r] == null);
    if (missing.length) return reject(`missing:${missing.join(',')}`);
    const params: unknown[] = [m.entityId, a.orgId, a.userId];
    const cols: Record<string, string> = { id: '$1', org_id: '$2', updated_by: '$3' };
    const fieldTs: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.data)) { Object.assign(cols, sqlValue(def, k, v, params)); fieldTs[k] = clientTs; }
    if (m.entity === 'consents' && !m.data.recorded_by) { cols.recorded_by = '$3'; }
    if (m.entity === 'review_events') { cols.created_by = '$3'; }
    params.push(JSON.stringify(fieldTs));
    cols.field_ts = `$${params.length}::jsonb`;
    const r = await t.query(`INSERT INTO ${def.table} (${Object.keys(cols).join(', ')}) VALUES (${Object.values(cols).join(', ')}) RETURNING version`, params);
    version = r.rows[0].version;
  } else {
    const fieldTs: Record<string, string> = cur.field_ts ?? {};
    const params: unknown[] = [m.entityId, a.userId];
    const sets: Record<string, string> = { updated_by: '$2' };
    const conflicts: string[] = [];
    let geomConflict = false;
    if (m.op === 'delete') {
      sets.deleted_at = 'now()';
    } else {
      for (const [k, v] of Object.entries(m.data)) {
        const serverTs = fieldTs[k];
        const stale = cur.version > m.baseVersion && serverTs && serverTs > clientTs;
        const curVal = k in cur ? cur[k] : undefined;
        if (stale && !sameValue(curVal, v)) {
          conflicts.push(k);
          if (GEOM_FIELDS.has(k)) geomConflict = true;
          continue; // Serverwert bleibt
        }
        Object.assign(sets, sqlValue(def, k, v, params));
        fieldTs[k] = clientTs;
      }
    }
    params.push(JSON.stringify(fieldTs));
    sets.field_ts = `$${params.length}::jsonb`;
    const r = await t.query(`UPDATE ${def.table} SET ${Object.entries(sets).map(([c, e]) => `${c} = ${e}`).join(', ')} WHERE id = $1 RETURNING version`, params);
    version = r.rows[0].version;
    if (conflicts.length) {
      const resolution = geomConflict ? 'manual' : conflicts.length === Object.keys(m.data).length ? 'server_kept' : 'merged';
      await t.query(`INSERT INTO sync_conflicts (org_id, entity, entity_id, mutation_id, user_id, client_data, server_data, fields, resolution) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [a.orgId, m.entity, m.entityId, m.mutationId, a.userId, JSON.stringify(m.data), JSON.stringify(Object.fromEntries(conflicts.map((c) => [c, cur[c]]))), conflicts, resolution]);
      out.conflicts.push({ mutationId: m.mutationId, entityId: m.entityId, fields: conflicts, serverVersion: version, resolution });
    }
  }
  out.applied.push({ mutationId: m.mutationId, entityId: m.entityId, version });
  await t.query('INSERT INTO sync_mutations (mutation_id, user_id, device_id, entity, entity_id, result) VALUES ($1,$2,$3,$4,$5,$6)',
    [m.mutationId, a.userId, deviceId, m.entity, m.entityId, JSON.stringify({ version })]);
  return m.entity;
}

export interface PullResult { changes: Partial<Record<SyncEntity, Record<string, unknown>[]>>; cursor: number; hasMore: boolean }

export async function pull(t: Tx, a: AuthCtx, since: number, limit = 500, safetySeconds = 2): Promise<PullResult> {
  const farmerOnly = isOnlyFarmer(a);
  const pii = can(a.roles, 'farmer.read_pii');
  const results: [SyncEntity, Record<string, unknown>[]][] = [];
  for (const e of SYNC_ENTITIES) {
    const def = ENTITIES[e];
    if (!can(a.roles, def.readAction)) continue;
    let scope = '';
    const params: unknown[] = [since, limit + 1, safetySeconds];
    if (farmerOnly) {
      params.push(a.farmerId);
      if (e === 'farmers') scope = ` AND id = $4`;
      else if ('farmer_id' in def.fields) scope = ` AND farmer_id = $4`;
      else if (def.plotField) scope = ` AND ${def.plotField} IN (SELECT id FROM plots WHERE farmer_id = $4)`;
      else if (e === 'legal_documents') scope = ` AND (farmer_id = $4 OR plot_id IN (SELECT id FROM plots WHERE farmer_id = $4))`;
      else continue;
    }
    const r = await t.query(`SELECT ${def.select} FROM ${def.table} WHERE rev > $1 AND updated_at < now() - make_interval(secs => $3)${scope} ORDER BY rev LIMIT $2`, params);
    results.push([e, r.rows.map((row) => (def.present ? def.present(row, pii) : row))]);
  }
  // Cursor: kleinste "letzte rev" unter den vollen Seiten, sonst größte rev
  let cursor = since, hasMore = false, bound = Infinity;
  for (const [, rows] of results) {
    if (rows.length > limit) { hasMore = true; bound = Math.min(bound, Number(rows[limit - 1].rev)); }
  }
  const changes: PullResult['changes'] = {};
  for (const [e, rows] of results) {
    const kept = rows.slice(0, limit).filter((r) => Number(r.rev) <= bound);
    if (kept.length) changes[e] = kept;
    for (const r of kept) cursor = Math.max(cursor, Number(r.rev));
  }
  // Änderungen der letzten `safetySeconds` Sekunden kommen beim nächsten Pull.
  return { changes, cursor, hasMore };
}
