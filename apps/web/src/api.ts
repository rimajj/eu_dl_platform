// HTTP-Zugriff auf die API mit automatischer Token-Erneuerung. Tokens liegen in IndexedDB,
// damit die App nach einem Neustart ohne Netz weiterarbeiten kann.
import { getMeta, setMeta } from './db';

export interface Session { accessToken: string; refreshToken: string; memberships: { orgId: string; orgName: string; orgType: string; role: string; farmerId: string | null }[]; orgId: string }

let session: Session | null = null;

/** Basis-URL der API. Leer = gleicher Server (PWA). In der Android-Hülle über VITE_API_BASE oder die Einstellung "server". */
export const API_BASE: string = (localStorage.getItem('server') || import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
export const apiUrl = (path: string) => `${API_BASE}/api${path}`;

export async function loadSession(): Promise<Session | null> {
  session = await getMeta<Session | null>('session', null);
  return session;
}
export function currentSession() { return session; }
export async function setSession(s: Session | null) { session = s; await setMeta('session', s); }

export function roles(): string[] {
  return session?.memberships.filter((m) => m.orgId === session!.orgId).map((m) => m.role) ?? [];
}
export function hasRole(...r: string[]) { return roles().some((x) => r.includes(x)); }

export class ApiError extends Error { constructor(public status: number, public body: unknown) { super(`HTTP ${status}`); } }

async function refresh(): Promise<boolean> {
  if (!session?.refreshToken) return false;
  const r = await fetch(apiUrl('/auth/refresh'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) });
  if (!r.ok) return false;
  const j = await r.json();
  await setSession({ ...session, accessToken: j.accessToken, refreshToken: j.refreshToken, memberships: j.memberships });
  return true;
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown; raw?: boolean } = {}): Promise<T> {
  const doFetch = () => {
    const headers = new Headers(init.headers);
    if (session) { headers.set('Authorization', `Bearer ${session.accessToken}`); headers.set('X-Org-Id', session.orgId); }
    let body = init.body;
    if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(init.json); }
    return fetch(apiUrl(path), { ...init, headers, body });
  };
  let r = await doFetch();
  if (r.status === 401 && (await refresh())) r = await doFetch();
  if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => null));
  if (init.raw) return r as unknown as T;
  if (init.method === 'HEAD') return r as unknown as T;
  const ct = r.headers.get('content-type') ?? '';
  return (ct.includes('json') ? r.json() : r.text()) as Promise<T>;
}

export async function login(loginName: string, password: string) {
  const r = await fetch(apiUrl('/auth/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: loginName, password }) });
  if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => null));
  const j = await r.json();
  await setSession({ ...j, orgId: j.memberships[0].orgId });
}

export async function otpRequest(phone: string) { await api('/auth/otp/request', { method: 'POST', json: { phone } }); }
export async function otpVerify(phone: string, code: string) {
  const r = await fetch(apiUrl('/auth/otp/verify'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, code }) });
  if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => null));
  const j = await r.json();
  await setSession({ ...j, orgId: j.memberships[0].orgId });
}

/** Datei im Browser herunterladen (PDF, GeoJSON …) mit Auth-Header */
export async function download(path: string, filename: string) {
  const r = await api<Response>(path, { raw: true });
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
