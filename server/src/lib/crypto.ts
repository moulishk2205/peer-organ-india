import crypto from 'node:crypto';
import { config } from '../config.js';

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, SCRYPT, (err, key) =>
      err ? reject(err) : resolve(`scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`),
    ),
  );
}

export function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // Always do the work, even for unknown users, to avoid user-enumeration timing leaks.
  const parts = (stored ?? 'scrypt$32768$AAAAAAAAAAAAAAAAAAAAAA==$AAAA').split('$');
  const N = Number(parts[1]);
  const salt = Buffer.from(parts[2], 'base64');
  const expected = Buffer.from(parts[3], 'base64');
  return new Promise((resolve) =>
    crypto.scrypt(password, salt, 64, { ...SCRYPT, N }, (err, key) => {
      if (err || !stored || key.length !== expected.length) return resolve(false);
      resolve(crypto.timingSafeEqual(key, expected));
    }),
  );
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** Keyed hash used for identifiers we must match on but must not store (Aadhaar, API keys, OTPs). */
export const peppered = (value: string) => crypto.createHmac('sha256', config.hashPepper).update(value).digest('hex');

export function randomDigits(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += crypto.randomInt(0, 10).toString();
  return s;
}

/** AES-256-GCM field encryption for secrets at rest (MFA seeds etc.). */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.encryptionKey.subarray(0, 32), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decrypt(payload: string): string {
  const [v, iv, tag, data] = payload.split(':');
  if (v !== 'v1') throw new Error('Unknown ciphertext version');
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.encryptionKey.subarray(0, 32), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

/**
 * Server-side digital signature record. In production this is replaced by / combined with
 * Aadhaar eSign or a Class-3 DSC via the e-sign adapter; the record format stays the same.
 */
export function signRecord(signerId: string, signerName: string, contentHash: string) {
  const signedAt = new Date().toISOString();
  const mac = crypto
    .createHmac('sha256', config.signingKey)
    .update(`${signerId}|${contentHash}|${signedAt}`)
    .digest('hex');
  return { signerId, signerName, contentHash, signedAt, method: 'PLATFORM_HMAC', mac };
}

export function verifySignature(sig: { signerId: string; contentHash: string; signedAt: string; mac: string }) {
  const mac = crypto
    .createHmac('sha256', config.signingKey)
    .update(`${sig.signerId}|${sig.contentHash}|${sig.signedAt}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(sig.mac));
}
