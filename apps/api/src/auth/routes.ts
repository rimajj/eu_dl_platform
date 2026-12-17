// Anmeldung: Passwort oder Einmalcode (SMS/WhatsApp). Access-Token (JWT, 30 min) + Refresh-Token (60 Tage, rotierend).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SignJWT, jwtVerify } from 'jose';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Role } from '@chacra/shared';
import { config } from '../config.js';
import { asSystem } from '../db.js';
import { blindIndex, hashPassword, randomToken, sha256, verifyPassword } from '../crypto.js';
import { otpSender } from './otp.js';
import { HttpError } from '../http.js';

const secret = new TextEncoder().encode(config.jwtSecret);

export interface Membership { orgId: string; orgName: string; orgType: string; role: Role; farmerId: string | null }
export interface AuthCtx { userId: string; orgId: string; roles: Role[]; farmerId: string | null; memberships: Membership[]; locale: string }

declare module 'fastify' {
  interface FastifyRequest { auth?: AuthCtx }
}

async function memberships(userId: string): Promise<Membership[]> {
  return asSystem(async (tx) => {
    const r = await tx.query(`SELECT m.org_id, o.name, o.type, m.role, m.farmer_id FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 ORDER BY o.name`, [userId]);
    return r.rows.map((x) => ({ orgId: x.org_id, orgName: x.name, orgType: x.type, role: x.role, farmerId: x.farmer_id }));
  });
}

async function issueTokens(userId: string) {
  const access = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setIssuedAt().setExpirationTime('30m').sign(secret);
  const refresh = randomToken();
  await asSystem((tx) => tx.query(`INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '60 days')`, [userId, sha256(refresh)]));
  return { accessToken: access, refreshToken: refresh, memberships: await memberships(userId) };
}

/** Liest Token + gewählten Mandanten (Header X-Org-Id) und setzt req.auth. */
export async function authenticate(req: FastifyRequest): Promise<AuthCtx> {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw new HttpError(401, 'unauthenticated');
  let userId: string;
  try {
    const { payload } = await jwtVerify(h.slice(7), secret);
    userId = payload.sub!;
  } catch {
    throw new HttpError(401, 'invalid_token');
  }
  const ms = await memberships(userId);
  if (!ms.length) throw new HttpError(403, 'no_membership');
  const wanted = (req.headers['x-org-id'] as string | undefined) ?? ms[0].orgId;
  const inOrg = ms.filter((m) => m.orgId === wanted);
  if (!inOrg.length) throw new HttpError(403, 'not_member_of_org');
  const locale = await asSystem(async (tx) => (await tx.query('SELECT locale FROM users WHERE id=$1 AND NOT disabled', [userId])).rows[0]?.locale);
  if (!locale) throw new HttpError(401, 'user_disabled');
  return { userId, orgId: wanted, roles: inOrg.map((m) => m.role), farmerId: inOrg.find((m) => m.farmerId)?.farmerId ?? null, memberships: ms, locale };
}

const LoginBody = z.object({ login: z.string().min(3), password: z.string().min(1) });
const OtpRequest = z.object({ phone: z.string().min(6) });
const OtpVerify = z.object({ phone: z.string().min(6), code: z.string().length(6) });

async function findUserByLogin(login: string) {
  return asSystem(async (tx) => {
    const byEmail = await tx.query('SELECT id, password_hash, locale, disabled FROM users WHERE lower(email) = lower($1)', [login]);
    if (byEmail.rows[0]) return byEmail.rows[0];
    const byPhone = await tx.query('SELECT id, password_hash, locale, disabled FROM users WHERE phone_hash = $1', [blindIndex(normalizePhone(login))]);
    return byPhone.rows[0];
  });
}

export function normalizePhone(p: string): string {
  const digits = p.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.length === 9 && digits.startsWith('9')) return '+51' + digits; // Mobilnummer Peru
  return '+' + digits;
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { login, password } = LoginBody.parse(req.body);
    const u = await findUserByLogin(login);
    if (!u || u.disabled || !(await verifyPassword(password, u.password_hash))) throw new HttpError(401, 'invalid_credentials');
    return issueTokens(u.id);
  });

  app.post('/auth/otp/request', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    const { phone } = OtpRequest.parse(req.body);
    const p = normalizePhone(phone);
    const u = await asSystem(async (tx) => (await tx.query('SELECT id, locale FROM users WHERE phone_hash=$1 AND NOT disabled', [blindIndex(p)])).rows[0]);
    // Gleiche Antwort, ob Nutzer existiert oder nicht (keine Nummern-Enumeration)
    if (u) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await asSystem((tx) => tx.query(`INSERT INTO otp_codes (user_id, code_hash, channel, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`, [u.id, sha256(u.id + code), otpSender().name]));
      await otpSender().send(p, code, u.locale);
    }
    return { sent: true };
  });

  app.post('/auth/otp/verify', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const { phone, code } = OtpVerify.parse(req.body);
    const p = normalizePhone(phone);
    const userId = await asSystem(async (tx) => {
      const u = (await tx.query('SELECT id FROM users WHERE phone_hash=$1 AND NOT disabled', [blindIndex(p)])).rows[0];
      if (!u) return null;
      const otp = (await tx.query(`SELECT id, code_hash, attempts FROM otp_codes WHERE user_id=$1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [u.id])).rows[0];
      if (!otp || otp.attempts >= 5) return null;
      if (otp.code_hash !== sha256(u.id + code)) {
        await tx.query('UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1', [otp.id]);
        return null;
      }
      await tx.query('UPDATE otp_codes SET used_at = now() WHERE id=$1', [otp.id]);
      return u.id as string;
    });
    if (!userId) throw new HttpError(401, 'invalid_code');
    return issueTokens(userId);
  });

  app.post('/auth/refresh', async (req) => {
    const { refreshToken } = z.object({ refreshToken: z.string() }).parse(req.body);
    const userId = await asSystem(async (tx) => {
      const r = (await tx.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id`, [sha256(refreshToken)])).rows[0];
      return r?.user_id as string | undefined;
    });
    if (!userId) throw new HttpError(401, 'invalid_refresh');
    return issueTokens(userId);
  });

  app.post('/auth/logout', async (req) => {
    const { refreshToken } = z.object({ refreshToken: z.string() }).parse(req.body);
    await asSystem((tx) => tx.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash=$1', [sha256(refreshToken)]));
    return { ok: true };
  });

  app.get('/me', async (req) => {
    const a = await authenticate(req);
    return { userId: a.userId, orgId: a.orgId, roles: a.roles, farmerId: a.farmerId, memberships: a.memberships, locale: a.locale };
  });

  app.post('/me/password', async (req) => {
    const a = await authenticate(req);
    const { current, next } = z.object({ current: z.string().optional(), next: z.string().min(10) }).parse(req.body);
    await asSystem(async (tx) => {
      const u = (await tx.query('SELECT password_hash FROM users WHERE id=$1', [a.userId])).rows[0];
      if (u.password_hash && !(await verifyPassword(current ?? '', u.password_hash))) throw new HttpError(403, 'wrong_password');
      await tx.query('UPDATE users SET password_hash=$2 WHERE id=$1', [a.userId, await hashPassword(next)]);
    });
    return { ok: true };
  });
}
