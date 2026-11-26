import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { can, STATE_WIDE_ROLES, type Permission } from './roles.js';
import type { Actor } from '../audit/audit.js';

export const COOKIE = 'po_sid';

export type AuthUser = {
  id: string;
  sessionId: string;
  kind: 'STAFF' | 'CITIZEN';
  name: string;
  email: string | null;
  phone: string | null;
  orgId: string | null;
  roles: string[];
  mfaEnabled: boolean;
  mfaPassed: boolean;
  identityVerified: boolean;
  lang: string;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const requireStaffMfa = process.env.REQUIRE_STAFF_MFA ? process.env.REQUIRE_STAFF_MFA === 'true' : config.isProd;

export async function createSession(res: Response, req: Request, userId: string, kind: 'STAFF' | 'CITIZEN', mfaPassed: boolean) {
  const token = randomToken(32);
  const hours = config.sessionAbsoluteHours;
  await db.query(
    `INSERT INTO sessions(user_id, token_hash, mfa_passed, expires_at, ip, user_agent)
     VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval, $5, $6)`,
    [userId, sha256(token), mfaPassed, String(hours), req.ip ?? null, (req.headers['user-agent'] ?? '').slice(0, 300)],
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: hours * 3600 * 1000,
  });
  return token;
}

export async function destroySession(req: Request, res: Response) {
  if (req.user) await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.user.sessionId]);
  res.clearCookie(COOKIE, { path: '/' });
}

function tokenFrom(req: Request): string | null {
  const c = (req as any).cookies?.[COOKIE];
  if (c) return c;
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return null;
}

/** Loads the session (if any) onto req.user. Never rejects; use requireAuth for that. */
export async function loadSession(req: Request, _res: Response, next: NextFunction) {
  const token = tokenFrom(req);
  if (!token) return next();
  const row = await db.one<any>(
    `SELECT s.id AS sid, s.mfa_passed, s.last_seen_at, s.expires_at, s.revoked_at,
            u.id, u.kind, u.name, u.email, u.phone, u.org_id, u.roles, u.mfa_enabled, u.status,
            u.identity_verified_at, u.preferred_lang, o.status AS org_status
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN organizations o ON o.id = u.org_id
      WHERE s.token_hash = $1`,
    [sha256(token)],
  );
  if (!row || row.revoked_at || new Date(row.expires_at) < new Date() || row.status !== 'ACTIVE') return next();
  const idleMin = row.kind === 'STAFF' ? config.sessionIdleMinutes : config.citizenSessionIdleMinutes;
  const idleMs = Date.now() - new Date(row.last_seen_at).getTime();
  if (idleMs > idleMin * 60_000) {
    await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [row.sid]);
    return next();
  }
  if (row.kind === 'STAFF' && row.org_id && row.org_status !== 'ACTIVE') return next();
  if (idleMs > 60_000) await db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.sid]);
  req.user = {
    id: row.id,
    sessionId: row.sid,
    kind: row.kind,
    name: row.name,
    email: row.email,
    phone: row.phone,
    orgId: row.org_id,
    roles: row.roles ?? [],
    mfaEnabled: row.mfa_enabled,
    mfaPassed: row.mfa_passed,
    identityVerified: !!row.identity_verified_at,
    lang: row.preferred_lang,
  };
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const u = req.user;
  if (!u) return next(unauthorized());
  if (u.kind === 'STAFF') {
    if (u.mfaEnabled && !u.mfaPassed) return next(unauthorized('MFA verification required'));
    if (requireStaffMfa && !u.mfaEnabled && !req.path.startsWith('/auth/') && !req.originalUrl.startsWith('/api/auth/')) {
      return next(forbidden('Multi-factor authentication must be enrolled before using the platform'));
    }
  }
  next();
}

export function requireStaff(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  if (req.user.kind !== 'STAFF') return next(forbidden('Staff access only'));
  next();
}

export function requireCitizen(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  if (req.user.kind !== 'CITIZEN') return next(forbidden('Citizen access only'));
  next();
}

export const requirePerm = (...perms: Permission[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(unauthorized());
  if (!perms.some((p) => can(req.user!.roles, p))) return next(forbidden());
  next();
};

export const hasPerm = (req: Request, perm: Permission) => !!req.user && can(req.user.roles, perm);
export const isStateWide = (req: Request) => !!req.user && req.user.roles.some((r) => (STATE_WIDE_ROLES as string[]).includes(r));

export const actorOf = (req: Request): Actor => ({ userId: req.user?.id ?? null, orgId: req.user?.orgId ?? null, ip: req.ip ?? null });

/**
 * Hospital data isolation: staff may access an entity owned by their own organisation,
 * state-wide roles may access everything, and anyone else needs an active break-glass grant
 * (which is logged and reviewed).
 */
export async function assertOrgAccess(req: Request, ownerOrgId: string | null, entityType: string, entityId: string, extraOrgIds: (string | null)[] = []) {
  const u = req.user;
  if (!u) throw unauthorized();
  if (isStateWide(req)) return;
  if (u.orgId && (u.orgId === ownerOrgId || extraOrgIds.includes(u.orgId))) return;
  const grant = await db.one(
    'SELECT id FROM break_glass WHERE user_id = $1 AND entity_type = $2 AND entity_id = $3 AND expires_at > now()',
    [u.id, entityType, entityId],
  );
  if (grant) return;
  throw forbidden('This record belongs to another hospital. Use emergency (break-glass) access if clinically necessary.');
}

/** CSRF defence: state-changing browser requests must carry a custom header (blocked cross-site by CORS). */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.headers.authorization?.startsWith('Bearer ') || req.headers['x-device-key']) return next();
  if (req.headers['x-requested-with'] === 'peer-organ-web') return next();
  next(forbidden('Missing anti-CSRF header'));
}
