// Passwörter (scrypt), Feldverschlüsselung (AES-256-GCM) und Blind-Index (HMAC-SHA256).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt as _scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { config } from './config.js';

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function scrypt(pw: string, salt: Buffer, len: number): Promise<Buffer> {
  return new Promise((res, rej) => _scrypt(pw, salt, len, SCRYPT, (e, k) => (e ? rej(e) : res(k))));
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 32);
  return ['scrypt', salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [alg, s, k] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const key = await scrypt(pw, Buffer.from(s, 'base64'), 32);
  const ref = Buffer.from(k, 'base64');
  return ref.length === key.length && timingSafeEqual(ref, key);
}

function fieldKey(): Buffer {
  const k = Buffer.from(config.fieldKey, 'base64');
  if (k.length !== 32) throw new Error('FIELD_ENCRYPTION_KEY muss 32 Byte (Base64) sein');
  return k;
}

export function encryptField(plain: string | null | undefined): string | null {
  if (plain == null || plain === '') return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', fieldKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}

export function decryptField(value: string | null | undefined): string | null {
  if (!value) return null;
  const [v, iv, tag, data] = value.split('.');
  if (v !== 'v1') throw new Error('unbekanntes Verschlüsselungsformat');
  const d = createDecipheriv('aes-256-gcm', fieldKey(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

export function blindIndex(value: string | null | undefined): string | null {
  if (!value) return null;
  return createHmac('sha256', config.blindIndexKey).update(value.replace(/\s+/g, '').toUpperCase()).digest('hex');
}

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** DNI für Anzeige maskieren: 4567**** */
export function maskDni(dni: string | null): string | null {
  return dni ? dni.slice(0, 4) + '*'.repeat(Math.max(0, dni.length - 4)) : null;
}
