// Datenbankzugriff. Jede Anfrage läuft in einer Transaktion mit gesetztem Mandantenkontext,
// damit die Row-Level-Security-Policies greifen.
import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric → number
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v))); // bigint → number
pg.types.setTypeParser(1082, (v) => v); // date als 'YYYY-MM-DD'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export interface DbCtx { userId?: string | null; orgIds: string[]; bypass?: boolean }
export type Tx = pg.PoolClient;

export async function withTx<T>(ctx: DbCtx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.org_ids', $1, true), set_config('app.user_id', $2, true), set_config('app.bypass', $3, true)`,
      [`{${ctx.orgIds.join(',')}}`, ctx.userId ?? '', ctx.bypass ? 'on' : 'off']);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Systemkontext (Worker, Seeds, Login): umgeht RLS bewusst. Nur serverintern verwenden. */
export function asSystem<T>(fn: (tx: Tx) => Promise<T>, userId: string | null = null): Promise<T> {
  return withTx({ orgIds: [], bypass: true, userId }, fn);
}
