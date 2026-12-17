// HTTP-Hilfen: Fehler, Rechteprüfung, Kontext.
import type { FastifyRequest } from 'fastify';
import type { Role } from '@chacra/shared';
import { authenticate, type AuthCtx } from './auth/routes.js';
import { can, type Action } from './rbac.js';
import { withTx, type Tx } from './db.js';

export class HttpError extends Error {
  constructor(public status: number, public code: string, public details?: unknown) { super(code); }
}

/** Authentifiziert, prüft Recht und liefert den Kontext. */
export async function guard(req: FastifyRequest, action: Action): Promise<AuthCtx> {
  const a = req.auth ?? (req.auth = await authenticate(req));
  if (!can(a.roles, action)) throw new HttpError(403, 'forbidden', { action });
  return a;
}

/** Transaktion im Mandantenkontext des Nutzers. */
export function tx<T>(a: AuthCtx, fn: (t: Tx) => Promise<T>): Promise<T> {
  return withTx({ userId: a.userId, orgIds: [a.orgId] }, fn);
}

export function isOnlyFarmer(a: AuthCtx): boolean {
  return a.roles.every((r: Role) => r === 'farmer');
}

/** Bauern sehen nur eigene Daten. Liefert SQL-Bedingung + Parameter. */
export function farmerScope(a: AuthCtx, column = 'farmer_id', paramIndex = 1): { sql: string; params: unknown[] } {
  if (isOnlyFarmer(a)) return { sql: ` AND ${column} = $${paramIndex}`, params: [a.farmerId] };
  return { sql: '', params: [] };
}
