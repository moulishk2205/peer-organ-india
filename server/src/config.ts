import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

export const DATA_DIR = path.resolve(env.DATA_DIR ?? path.join(process.cwd(), 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

/**
 * Secrets. In production they MUST come from the environment (or a secret manager that
 * injects env vars). In development we generate them once and persist them under DATA_DIR
 * so that encrypted fields survive restarts.
 */
function loadDevKeys(): Record<string, string> {
  const file = path.join(DATA_DIR, 'dev-keys.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const keys = {
    ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    HASH_PEPPER: crypto.randomBytes(32).toString('base64'),
    SIGNING_KEY: crypto.randomBytes(32).toString('base64'),
  };
  fs.writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 });
  return keys;
}

function secret(name: 'ENCRYPTION_KEY' | 'HASH_PEPPER' | 'SIGNING_KEY'): Buffer {
  const v = env[name];
  if (v) {
    const buf = Buffer.from(v, 'base64');
    if (buf.length < 32) throw new Error(`${name} must be at least 32 bytes, base64 encoded`);
    return buf;
  }
  if (isProd) throw new Error(`${name} is required in production`);
  return Buffer.from(loadDevKeys()[name], 'base64');
}

export const config = {
  isProd,
  isTest: env.NODE_ENV === 'test',
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL || null,
  publicOrigin: env.PUBLIC_ORIGIN ?? 'http://localhost:4000',
  extraOrigins: (env.EXTRA_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  trustProxy: env.TRUST_PROXY ?? (isProd ? '1' : 'false'),
  stateName: env.STATE_NAME ?? 'Tamil Nadu',
  stateCode: env.STATE_CODE ?? 'TN',
  /** When true, OTPs are returned in API responses and printed to the console. Never enable in production. */
  devShowOtp: !isProd && env.DEV_SHOW_OTP !== 'false',
  /** One-click demo sign-in for seeded @demo.in accounts. Off in production unless DEMO_LOGIN=true (staging/training). */
  demoLogin: env.DEMO_LOGIN ? env.DEMO_LOGIN === 'true' : !isProd,
  smsProvider: env.SMS_PROVIDER ?? 'console',
  storageDir: path.join(DATA_DIR, 'uploads'),
  sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES ?? 30),
  sessionAbsoluteHours: Number(env.SESSION_ABSOLUTE_HOURS ?? 12),
  citizenSessionIdleMinutes: Number(env.CITIZEN_SESSION_IDLE_MINUTES ?? 60),
  jobIntervalMs: Number(env.JOB_INTERVAL_MS ?? 15000),
  maxUploadMb: Number(env.MAX_UPLOAD_MB ?? 15),
  encryptionKey: secret('ENCRYPTION_KEY'),
  hashPepper: secret('HASH_PEPPER'),
  signingKey: secret('SIGNING_KEY'),
  webDist: path.resolve(env.WEB_DIST ?? path.join(process.cwd(), '..', 'web', 'dist')),
};

fs.mkdirSync(config.storageDir, { recursive: true });
