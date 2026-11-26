import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, HttpError, notFound, parse, unauthorized } from '../lib/errors.js';
import { decrypt, encrypt, hashPassword, peppered, randomDigits, sha256, verifyPassword } from '../lib/crypto.js';
import { actorOf, createSession, destroySession, requireAuth, requireStaffMfa } from '../auth/session.js';
import { newTotpSecret, otpauthUri, verifyTotp } from '../auth/totp.js';
import { audit } from '../audit/audit.js';
import { identity, sms } from '../integrations/index.js';
import { ROLES } from '../auth/roles.js';

export const authRouter = Router();

const strict = rateLimit({ windowMs: 15 * 60_000, limit: config.isTest ? 10000 : 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } } });

const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128)
  .refine((p) => /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p), 'Use upper-case, lower-case letters and digits');
const phoneSchema = z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number');

export async function meView(userId: string) {
  const u = await db.one<any>(
    `SELECT u.id, u.kind, u.name, u.email, u.phone, u.roles, u.designation, u.org_id, u.mfa_enabled, u.hpr_id, u.hpr_verified,
            u.abha_id, u.aadhaar_last4, u.identity_verified_at, u.preferred_lang, u.last_login_at,
            o.name AS org_name, o.type AS org_type, o.district AS org_district
       FROM users u LEFT JOIN organizations o ON o.id = u.org_id WHERE u.id = $1`,
    [userId],
  );
  if (!u) throw notFound('User');
  return { ...u, mfaRequired: u.kind === 'STAFF' && requireStaffMfa && !u.mfa_enabled, roleLabels: (u.roles as string[]).map((r) => ROLES[r as keyof typeof ROLES] ?? r) };
}

// ---------------- Staff: email + password (+ TOTP) ----------------
authRouter.post('/staff/login', strict, async (req, res) => {
  const body = parse(z.object({ email: z.string().email().toLowerCase(), password: z.string().min(1).max(200) }), req.body);
  const u = await db.one<any>(`SELECT * FROM users WHERE email = $1 AND kind = 'STAFF'`, [body.email]);
  const ok = await verifyPassword(body.password, u?.password_hash ?? null);
  if (u?.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(423, 'Account temporarily locked after repeated failures. Try again in 15 minutes.', 'LOCKED');
  if (!u || !ok) {
    if (u) {
      const fails = u.failed_logins + 1;
      const lock = fails >= 5;
      await db.query(`UPDATE users SET failed_logins = $2, locked_until = CASE WHEN $3 THEN now() + interval '15 minutes' ELSE locked_until END WHERE id = $1`, [u.id, lock ? 0 : fails, lock]);
      await audit({ userId: u.id, orgId: u.org_id, ip: req.ip }, 'auth.login_failed', 'user', u.id, { lockout: fails >= 5 });
    }
    throw unauthorized('Invalid email or password');
  }
  if (u.status !== 'ACTIVE') throw unauthorized('Account is not active');
  if (u.org_id) {
    const org = await db.one<any>('SELECT status FROM organizations WHERE id = $1', [u.org_id]);
    if (org?.status !== 'ACTIVE') throw unauthorized('Your organisation is not active on the network');
  }
  await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
  await createSession(res, req, u.id, 'STAFF', !u.mfa_enabled);
  await audit({ userId: u.id, orgId: u.org_id, ip: req.ip }, 'auth.login', 'user', u.id, { mfaPending: u.mfa_enabled });
  res.json({ mfaRequired: u.mfa_enabled, user: u.mfa_enabled ? null : await meView(u.id) });
});

authRouter.post('/staff/mfa', strict, async (req, res) => {
  if (!req.user) throw unauthorized();
  const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
  const u = await db.one<any>('SELECT mfa_secret_enc, mfa_enabled, mfa_last_step, org_id FROM users WHERE id = $1', [req.user.id]);
  if (!u?.mfa_enabled || !u.mfa_secret_enc) throw badRequest('MFA is not enabled');
  const step = verifyTotp(decrypt(u.mfa_secret_enc), code, Number(u.mfa_last_step));
  if (step === null) {
    await audit(actorOf(req), 'auth.mfa_failed', 'user', req.user.id);
    throw unauthorized('Invalid authenticator code');
  }
  await db.query('UPDATE users SET mfa_last_step = $2 WHERE id = $1', [req.user.id, step]);
  await db.query('UPDATE sessions SET mfa_passed = true WHERE id = $1', [req.user.sessionId]);
  await audit(actorOf(req), 'auth.mfa_passed', 'user', req.user.id);
  res.json({ user: await meView(req.user.id) });
});

authRouter.post('/mfa/enroll/start', async (req, res) => {
  if (!req.user || req.user.kind !== 'STAFF') throw unauthorized();
  if (req.user.mfaEnabled) throw conflict('MFA already enabled');
  const secret = newTotpSecret();
  await db.query('UPDATE users SET mfa_secret_enc = $2 WHERE id = $1', [req.user.id, encrypt(secret)]);
  const uri = otpauthUri(secret, req.user.email ?? req.user.name);
  res.json({ secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
});

authRouter.post('/mfa/enroll/confirm', async (req, res) => {
  if (!req.user || req.user.kind !== 'STAFF') throw unauthorized();
  const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
  const u = await db.one<any>('SELECT mfa_secret_enc FROM users WHERE id = $1', [req.user.id]);
  if (!u?.mfa_secret_enc) throw badRequest('Start enrolment first');
  const step = verifyTotp(decrypt(u.mfa_secret_enc), code);
  if (step === null) throw badRequest('Code did not match. Check the time on your phone and try again.');
  await db.query('UPDATE users SET mfa_enabled = true, mfa_last_step = $2 WHERE id = $1', [req.user.id, step]);
  await db.query('UPDATE sessions SET mfa_passed = true WHERE id = $1', [req.user.sessionId]);
  await audit(actorOf(req), 'auth.mfa_enrolled', 'user', req.user.id);
  res.json({ user: await meView(req.user.id) });
});

// ---------------- Invitations (staff onboarding) ----------------
authRouter.get('/invite/:token', async (req, res) => {
  const inv = await db.one<any>(
    `SELECT i.email, i.name, i.roles, i.designation, i.hpr_id, i.expires_at, i.accepted_at, o.name AS org_name
       FROM invites i JOIN organizations o ON o.id = i.org_id WHERE i.token_hash = $1`,
    [sha256(req.params.token)],
  );
  if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw notFound('Invitation (it may have expired or been used)');
  res.json(inv);
});

authRouter.post('/invite/accept', strict, async (req, res) => {
  const body = parse(z.object({ token: z.string().min(20), password: passwordSchema, hprId: z.string().optional(), phone: phoneSchema.optional() }), req.body);
  const inv = await db.one<any>('SELECT * FROM invites WHERE token_hash = $1', [sha256(body.token)]);
  if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw notFound('Invitation');
  const hprId = body.hprId || inv.hpr_id;
  let hprVerified = false;
  if (hprId) {
    const r = await identity.verifyHpr(hprId);
    if (!r.verified) throw badRequest(r.reason ?? 'HPR verification failed');
    hprVerified = true;
  }
  const clinical = (inv.roles as string[]).some((r) => ['TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD'].includes(r));
  if (clinical && !hprVerified) throw badRequest('Clinicians must provide a Healthcare Professional Registry (HPR) ID');
  const hash = await hashPassword(body.password);
  const user = await db.tx(async () => {
    const existing = await db.one<any>('SELECT id FROM users WHERE email = $1', [inv.email]);
    if (existing) throw conflict('An account with this email already exists');
    const u = await db.one<any>(
      `INSERT INTO users(org_id, kind, name, email, phone, password_hash, roles, designation, hpr_id, hpr_verified, status)
       VALUES ($1,'STAFF',$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE') RETURNING id, org_id`,
      [inv.org_id, inv.name, inv.email, body.phone ?? null, hash, inv.roles, inv.designation, hprId ?? null, hprVerified],
    );
    await db.query('UPDATE invites SET accepted_at = now() WHERE id = $1', [inv.id]);
    return u;
  });
  await audit({ userId: user.id, orgId: user.org_id, ip: req.ip }, 'staff.invite_accepted', 'user', user.id, { roles: inv.roles, hprVerified });
  await createSession(res, req, user.id, 'STAFF', true);
  res.json({ user: await meView(user.id) });
});

// ---------------- Citizens: mobile OTP + Aadhaar/ABHA e-KYC ----------------
authRouter.post('/citizen/otp', strict, async (req, res) => {
  const { phone } = parse(z.object({ phone: phoneSchema }), req.body);
  const recent = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM otp_challenges WHERE destination = $1 AND created_at > now() - interval '10 minutes'`, [phone]);
  if ((recent?.n ?? 0) >= 5) throw new HttpError(429, 'Too many OTP requests. Please wait 10 minutes.', 'RATE_LIMITED');
  const code = randomDigits(6);
  await db.query(`INSERT INTO otp_challenges(destination, purpose, code_hash, expires_at) VALUES ($1,'CITIZEN_LOGIN',$2, now() + interval '5 minutes')`, [phone, peppered(`${phone}:${code}`)]);
  await sms.send(phone, `${code} is your Peer Organ India verification code. Valid for 5 minutes. Do not share it with anyone.`);
  res.json({ sent: true, expiresInSec: 300, ...(config.devShowOtp ? { devCode: code } : {}) });
});

authRouter.post('/citizen/verify', strict, async (req, res) => {
  const body = parse(z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/), name: z.string().min(2).max(120).optional() }), req.body);
  const ch = await db.one<any>(
    `SELECT * FROM otp_challenges WHERE destination = $1 AND purpose = 'CITIZEN_LOGIN' AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [body.phone],
  );
  if (!ch) throw unauthorized('OTP expired. Request a new one.');
  if (ch.attempts >= 5) throw unauthorized('Too many wrong attempts. Request a new OTP.');
  if (ch.code_hash !== peppered(`${body.phone}:${body.code}`)) {
    await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [ch.id]);
    throw unauthorized('Incorrect OTP');
  }
  await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [ch.id]);
  let u = await db.one<any>(`SELECT id, status, kind FROM users WHERE phone = $1`, [body.phone]);
  if (u && u.kind !== 'CITIZEN') throw unauthorized('This number belongs to a staff account. Use staff sign-in.');
  if (!u) {
    u = await db.one<any>(`INSERT INTO users(kind, name, phone, roles) VALUES ('CITIZEN',$1,$2,'{CITIZEN}') RETURNING id, status`, [body.name ?? 'Citizen', body.phone]);
    await audit({ userId: u.id, orgId: null, ip: req.ip }, 'citizen.registered', 'user', u.id, {});
  }
  if (u.status !== 'ACTIVE') throw unauthorized('Account is not active');
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  await createSession(res, req, u.id, 'CITIZEN', true);
  await audit({ userId: u.id, orgId: null, ip: req.ip }, 'auth.citizen_login', 'user', u.id, {});
  res.json({ user: await meView(u.id) });
});

authRouter.post('/citizen/kyc', requireAuth, async (req, res) => {
  if (req.user!.kind !== 'CITIZEN') throw unauthorized();
  const body = parse(
    z.object({
      name: z.string().min(2).max(120),
      dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      sex: z.enum(['M', 'F', 'O']),
      district: z.string().max(80).optional(),
      aadhaar: z.string().regex(/^\d{12}$/).optional(),
      abha: z.string().optional(),
      consent: z.literal(true, { error: 'Consent to e-KYC is required' }),
    }),
    req.body,
  );
  // Identity is verified once. After that, Aadhaar can never change, and name, date of birth
  // and sex change only through a profile change request approved by the State authority.
  const current = await db.one<any>('SELECT identity_verified_at FROM users WHERE id = $1', [req.user!.id]);
  if (current?.identity_verified_at) throw conflict('Your identity is already verified. To correct your name, date of birth or sex, send a change request from your profile.');
  let result;
  let token: string | null = null;
  let last4: string | null = null;
  if (body.aadhaar) {
    result = await identity.verifyAadhaar(body.aadhaar, body.name);
    token = peppered(`aadhaar:${body.aadhaar}`);
    last4 = body.aadhaar.slice(-4);
  } else if (body.abha) result = await identity.verifyAbha(body.abha);
  else throw badRequest('Provide an Aadhaar number or ABHA number');
  if (!result.verified) throw badRequest(result.reason ?? 'Verification failed');
  if (token) {
    const dup = await db.one<any>('SELECT id FROM users WHERE aadhaar_token = $1 AND id <> $2', [token, req.user!.id]);
    if (dup) throw conflict('This Aadhaar is already linked to another account');
  }
  await db.query(
    `UPDATE users SET name = $2, dob = $3, sex = $4, district = $5, abha_id = coalesce($6, abha_id), aadhaar_token = coalesce($7, aadhaar_token),
            aadhaar_last4 = coalesce($8, aadhaar_last4), aadhaar_verified_at = CASE WHEN $7::text IS NULL THEN aadhaar_verified_at ELSE now() END, identity_verified_at = now() WHERE id = $1`,
    [req.user!.id, body.name, body.dob, body.sex, body.district ?? null, result.abhaId ?? body.abha ?? null, token, last4],
  );
  await audit(actorOf(req), 'citizen.kyc_verified', 'user', req.user!.id, { method: body.aadhaar ? 'AADHAAR' : 'ABHA' });
  res.json({ user: await meView(req.user!.id) });
});

// ---------------- Demo / training environments only ----------------
export const DEMO_CITIZENS = [
  { phone: '9876543210', label: 'Pledged donor', description: 'Active organ pledge with faith-care preferences; also a regular B+ blood donor' },
  { phone: '9876500001', label: 'Transplant patient', description: 'Kidney transplant done, still waiting for a cornea; can write to the donor family' },
  { phone: '9876500002', label: 'Living donor', description: 'Donating a kidney to her husband through the paired exchange' },
  { phone: '9876500003', label: 'Donor family', description: 'Family member who consented to donation; sees approved updates and letters' },
  { phone: '9876500004', label: 'Rare blood donor', description: 'Bombay (Oh+) blood donor with an open emergency appeal to answer', tab: 'blood' },
];

/** Lists the seeded demo accounts so testers can sign in with one click. Never available in production. */
authRouter.get('/demo-accounts', async (_req, res) => {
  if (!config.demoLogin) return void res.json({ enabled: false, staff: [], citizens: [] });
  const staff = await db.query<any>(
    `SELECT u.email, u.name, u.roles, u.designation, o.name AS org_name, o.type AS org_type FROM users u LEFT JOIN organizations o ON o.id = u.org_id
      WHERE u.kind = 'STAFF' AND u.email LIKE '%@demo.in' AND u.status = 'ACTIVE' ORDER BY o.type DESC, o.name, u.email`,
  );
  res.json({ enabled: true, staff: staff.map((s) => ({ ...s, roleLabels: (s.roles as string[]).map((r) => ROLES[r as keyof typeof ROLES] ?? r) })), citizens: DEMO_CITIZENS });
});

authRouter.post('/demo-login', strict, async (req, res) => {
  if (!config.demoLogin) throw new HttpError(404, 'Not found', 'NOT_FOUND');
  const body = parse(z.object({ email: z.string().email().optional(), phone: z.string().optional() }), req.body);
  let u: any = null;
  if (body.email && body.email.toLowerCase().endsWith('@demo.in')) u = await db.one<any>(`SELECT id, kind, org_id, status FROM users WHERE email = $1 AND kind = 'STAFF'`, [body.email.toLowerCase()]);
  else if (body.phone && DEMO_CITIZENS.some((c) => c.phone === body.phone)) u = await db.one<any>(`SELECT id, kind, org_id, status FROM users WHERE phone = $1 AND kind = 'CITIZEN'`, [body.phone]);
  if (!u || u.status !== 'ACTIVE') throw notFound('Demo account');
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  await createSession(res, req, u.id, u.kind, true);
  await audit({ userId: u.id, orgId: u.org_id, ip: req.ip }, 'auth.demo_login', 'user', u.id, {});
  res.json({ user: await meView(u.id) });
});

// ---------------- Session management ----------------
authRouter.get('/me', async (req, res) => {
  if (!req.user) return void res.json({ user: null });
  if (req.user.kind === 'STAFF' && req.user.mfaEnabled && !req.user.mfaPassed) return void res.json({ mfaRequired: true, user: null });
  res.json({ user: await meView(req.user.id) });
});

authRouter.patch('/me', requireAuth, async (req, res) => {
  const body = parse(z.object({ preferredLang: z.enum(['en', 'ta']).optional(), name: z.string().min(2).max(120).optional() }), req.body);
  await db.query('UPDATE users SET preferred_lang = coalesce($2, preferred_lang), name = coalesce($3, name) WHERE id = $1', [req.user!.id, body.preferredLang ?? null, body.name ?? null]);
  res.json({ user: await meView(req.user!.id) });
});

authRouter.post('/password', requireAuth, strict, async (req, res) => {
  const body = parse(z.object({ current: z.string(), next: passwordSchema }), req.body);
  const u = await db.one<any>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]);
  if (!(await verifyPassword(body.current, u?.password_hash ?? null))) throw unauthorized('Current password is incorrect');
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user!.id, await hashPassword(body.next)]);
  await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [req.user!.id, req.user!.sessionId]);
  await audit(actorOf(req), 'auth.password_changed', 'user', req.user!.id);
  res.json({ ok: true });
});

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const rows = await db.query(
    `SELECT id, created_at, last_seen_at, ip, user_agent, (id = $2) AS current FROM sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC`,
    [req.user!.id, req.user!.sessionId],
  );
  res.json(rows);
});

authRouter.delete('/sessions/:id', requireAuth, async (req, res) => {
  await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2', [req.params.id, req.user!.id]);
  await audit(actorOf(req), 'auth.session_revoked', 'session', String(req.params.id));
  res.json({ ok: true });
});

authRouter.post('/logout', async (req, res) => {
  if (req.user) await audit(actorOf(req), 'auth.logout', 'user', req.user.id);
  await destroySession(req, res);
  res.json({ ok: true });
});
