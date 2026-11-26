import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { actorOf, hasPerm, isStateWide, requireAuth, requirePerm, requireStaff } from '../auth/session.js';
import { ROLES } from '../auth/roles.js';
import { audit } from '../audit/audit.js';
import { identity } from '../integrations/index.js';
import { notifyState } from '../notify/notify.js';
import { ORGANS } from '../domain/medical.js';

export const orgRouter = Router();
export const staffRouter = Router();

const capabilitiesSchema = z.object({
  transplant_organs: z.array(z.enum(ORGANS)).default([]),
  retrieval_centre: z.boolean().default(false),
  icu_beds: z.number().int().min(0).max(5000).default(0),
  hla_lab: z.boolean().default(false),
  helipad: z.boolean().default(false),
});

const applySchema = z.object({
  name: z.string().min(3).max(200),
  hfrId: z.string(),
  thotaRegNo: z.string().min(3).max(60),
  thotaValidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  district: z.string().min(2).max(80),
  city: z.string().min(2).max(80),
  address: z.string().min(5).max(400),
  lat: z.number().min(6).max(37),
  lng: z.number().min(68).max(98),
  phone: z.string().min(8).max(20),
  email: z.string().email(),
  capabilities: capabilitiesSchema,
  admin: z.object({ name: z.string().min(2).max(120), email: z.string().email().toLowerCase(), hprId: z.string().optional(), designation: z.string().max(100).optional() }),
});

async function makeInvite(orgId: string, createdBy: string | null, i: { email: string; name: string; roles: string[]; designation?: string | null; hprId?: string | null }) {
  const token = randomToken(24);
  await db.query(
    `INSERT INTO invites(org_id, email, name, roles, designation, hpr_id, token_hash, expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now() + interval '7 days', $8)`,
    [orgId, i.email.toLowerCase(), i.name, i.roles, i.designation ?? null, i.hprId ?? null, sha256(token), createdBy],
  );
  // In production the link is e-mailed; we also return it once to the inviter.
  return `${config.publicOrigin}/invite/${token}`;
}

/** Public: a hospital applies to join the state network. */
orgRouter.post('/apply', rateLimit({ windowMs: 3600_000, limit: config.isTest ? 1000 : 10 }), async (req, res) => {
  const body = parse(applySchema, req.body);
  const hfr = await identity.verifyHfr(body.hfrId);
  if (!hfr.verified) throw badRequest(hfr.reason ?? 'HFR verification failed');
  if (new Date(body.thotaValidUntil) < new Date()) throw badRequest('THOTA registration has expired');
  const exists = await db.one('SELECT id FROM organizations WHERE hfr_id = $1', [body.hfrId]);
  if (exists) throw conflict('A hospital with this HFR ID has already applied');
  const org = await db.one<any>(
    `INSERT INTO organizations(type, name, hfr_id, thota_reg_no, thota_valid_until, district, city, state, address, lat, lng, phone, email, capabilities, contact, status)
     VALUES ('HOSPITAL',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'PENDING') RETURNING id`,
    [body.name, body.hfrId, body.thotaRegNo, body.thotaValidUntil, body.district, body.city, config.stateName, body.address, body.lat, body.lng, body.phone, body.email, JSON.stringify(body.capabilities), JSON.stringify(body.admin)],
  );
  await audit({ userId: null, orgId: org.id, ip: req.ip }, 'org.applied', 'organization', org.id, { name: body.name, hfrId: body.hfrId });
  await notifyState({ type: 'org', severity: 'info', title: `New hospital application: ${body.name}`, link: `/staff/admin/hospitals` });
  res.status(201).json({ id: org.id, status: 'PENDING', message: 'Application received. The State authority will verify your THOTA registration and contact the administrator.' });
});

orgRouter.get('/', requireAuth, requireStaff, async (req, res) => {
  const full = isStateWide(req);
  const rows = await db.query(
    full
      ? `SELECT o.*, (SELECT count(*)::int FROM users u WHERE u.org_id = o.id) AS staff_count FROM organizations o ORDER BY o.status = 'PENDING' DESC, o.name`
      : `SELECT id, type, name, short_code, district, city, lat, lng, capabilities, status FROM organizations WHERE status = 'ACTIVE' ORDER BY name`,
  );
  res.json(rows);
});

orgRouter.get('/:id', requireAuth, requireStaff, async (req, res) => {
  const org = await db.one<any>('SELECT * FROM organizations WHERE id = $1', [req.params.id]);
  if (!org) throw notFound('Organisation');
  if (!isStateWide(req) && req.user!.orgId !== org.id) {
    const { id, name, district, city, capabilities, status, type } = org;
    return void res.json({ id, name, district, city, capabilities, status, type });
  }
  res.json(org);
});

orgRouter.post('/:id/decision', requireAuth, requirePerm('org.approve'), async (req, res) => {
  const body = parse(z.object({ decision: z.enum(['APPROVE', 'REJECT', 'SUSPEND', 'REACTIVATE']), reason: z.string().max(500).optional() }), req.body);
  const org = await db.one<any>('SELECT * FROM organizations WHERE id = $1', [req.params.id]);
  if (!org) throw notFound('Organisation');
  if (['REJECT', 'SUSPEND'].includes(body.decision) && !body.reason) throw badRequest('A reason is required');
  let inviteUrl: string | null = null;
  const status = { APPROVE: 'ACTIVE', REACTIVATE: 'ACTIVE', REJECT: 'REJECTED', SUSPEND: 'SUSPENDED' }[body.decision];
  if (body.decision === 'APPROVE' && org.status !== 'PENDING') throw conflict('Only pending applications can be approved');
  await db.query('UPDATE organizations SET status = $2, status_reason = $3, approved_by = $4, approved_at = CASE WHEN $2 = \'ACTIVE\' THEN now() ELSE approved_at END WHERE id = $1', [
    org.id,
    status,
    body.reason ?? null,
    req.user!.id,
  ]);
  if (body.decision === 'APPROVE' && org.contact?.email) {
    inviteUrl = await makeInvite(org.id, req.user!.id, { email: org.contact.email, name: org.contact.name, roles: ['HOSPITAL_ADMIN'], designation: org.contact.designation, hprId: org.contact.hprId });
  }
  if (body.decision === 'SUSPEND') await db.query(`UPDATE sessions SET revoked_at = now() WHERE user_id IN (SELECT id FROM users WHERE org_id = $1) AND revoked_at IS NULL`, [org.id]);
  await audit(actorOf(req), `org.${body.decision.toLowerCase()}`, 'organization', org.id, { reason: body.reason ?? null });
  res.json({ status, inviteUrl });
});

orgRouter.patch('/mine', requireAuth, requirePerm('org.manage_own'), async (req, res) => {
  const body = parse(z.object({ phone: z.string().optional(), email: z.string().email().optional(), address: z.string().optional(), capabilities: capabilitiesSchema.optional(), thotaValidUntil: z.string().optional() }), req.body);
  const orgId = req.user!.orgId;
  if (!orgId) throw forbidden();
  await db.query(
    `UPDATE organizations SET phone = coalesce($2, phone), email = coalesce($3, email), address = coalesce($4, address),
            capabilities = coalesce($5::jsonb, capabilities), thota_valid_until = coalesce($6::date, thota_valid_until) WHERE id = $1`,
    [orgId, body.phone ?? null, body.email ?? null, body.address ?? null, body.capabilities ? JSON.stringify(body.capabilities) : null, body.thotaValidUntil ?? null],
  );
  await audit(actorOf(req), 'org.updated', 'organization', orgId, body);
  res.json(await db.one('SELECT * FROM organizations WHERE id = $1', [orgId]));
});

// ---------------- Staff management ----------------
staffRouter.get('/', requireStaff, async (req, res) => {
  const orgId = (req.query.orgId as string) || req.user!.orgId;
  if (orgId !== req.user!.orgId && !isStateWide(req)) throw forbidden();
  const rows = await db.query(
    `SELECT id, name, email, phone, roles, designation, hpr_id, hpr_verified, mfa_enabled, status, last_login_at, created_at FROM users WHERE org_id = $1 ORDER BY name`,
    [orgId],
  );
  res.json(rows);
});

/** Directory used to pick colleagues (e.g. brain-death board members). */
staffRouter.get('/directory', requireStaff, async (req, res) => {
  const role = typeof req.query.role === 'string' ? req.query.role : null;
  const rows = await db.query(
    `SELECT id, name, designation, roles FROM users WHERE org_id = $1 AND status = 'ACTIVE' AND kind = 'STAFF' AND ($2::text IS NULL OR $2 = ANY(roles)) ORDER BY name`,
    [req.user!.orgId, role],
  );
  res.json(rows);
});

staffRouter.get('/invites', requirePerm('staff.invite'), async (req, res) => {
  res.json(await db.query(`SELECT id, email, name, roles, expires_at, accepted_at, created_at FROM invites WHERE org_id = $1 ORDER BY created_at DESC`, [req.user!.orgId]));
});

const roleEnum = z.enum(Object.keys(ROLES).filter((r) => r !== 'CITIZEN' && r !== 'SYSTEM_ADMIN') as [string, ...string[]]);

staffRouter.post('/invite', requirePerm('staff.invite'), async (req, res) => {
  const body = parse(
    z.object({ email: z.string().email(), name: z.string().min(2).max(120), roles: z.array(roleEnum).min(1), designation: z.string().max(100).optional(), hprId: z.string().optional(), orgId: z.string().uuid().optional() }),
    req.body,
  );
  const orgId = body.orgId && isStateWide(req) ? body.orgId : req.user!.orgId;
  if (!orgId) throw forbidden();
  // Only state officers can create state-level roles.
  const stateRoles = ['SOTTO_OFFICER', 'AUTH_COMMITTEE'];
  if (body.roles.some((r) => stateRoles.includes(r)) && !hasPerm(req, 'org.approve')) throw forbidden('Only the State authority can grant state-level roles');
  const url = await makeInvite(orgId, req.user!.id, { ...body });
  await audit(actorOf(req), 'staff.invited', 'organization', orgId, { email: body.email, roles: body.roles });
  res.status(201).json({ inviteUrl: url, note: 'Share this one-time link with the staff member (valid 7 days). In production it is e-mailed automatically.' });
});

staffRouter.patch('/:id', requirePerm('staff.invite'), async (req, res) => {
  const body = parse(z.object({ roles: z.array(roleEnum).min(1).optional(), status: z.enum(['ACTIVE', 'DISABLED']).optional(), resetMfa: z.boolean().optional() }), req.body);
  const target = await db.one<any>('SELECT id, org_id FROM users WHERE id = $1', [req.params.id]);
  if (!target) throw notFound('User');
  if (target.org_id !== req.user!.orgId && !isStateWide(req)) throw forbidden();
  if (target.id === req.user!.id && body.status === 'DISABLED') throw badRequest('You cannot disable your own account');
  const stateRoles = ['SOTTO_OFFICER', 'AUTH_COMMITTEE'];
  if (body.roles?.some((r) => stateRoles.includes(r)) && !hasPerm(req, 'org.approve')) throw forbidden('Only the State authority can grant state-level roles');
  await db.query(
    `UPDATE users SET roles = coalesce($2, roles), status = coalesce($3, status),
            mfa_enabled = CASE WHEN $4 THEN false ELSE mfa_enabled END, mfa_secret_enc = CASE WHEN $4 THEN NULL ELSE mfa_secret_enc END WHERE id = $1`,
    [target.id, body.roles ?? null, body.status ?? null, !!body.resetMfa],
  );
  if (body.status === 'DISABLED' || body.roles || body.resetMfa) await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [target.id]);
  await audit(actorOf(req), 'staff.updated', 'user', target.id, body);
  res.json({ ok: true });
});
