import { Router, type Request } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, HttpError, notFound, parse, unauthorized } from '../lib/errors.js';
import { peppered, randomDigits } from '../lib/crypto.js';
import { nextCode } from '../lib/ids.js';
import { actorOf, hasPerm, requireAuth, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { ROLES } from '../auth/roles.js';
import { notifyOrgRoles, notifyState, notifyUsers, usersWithRoles } from '../notify/notify.js';
import { identity, sms } from '../integrations/index.js';

/**
 * Profiles for citizens and for staff (authorities).
 *  - Everyday details are self-service: for citizens email, address, district, emergency contact,
 *    language and SMS; for staff language and SMS.
 *  - Identity details change only through a request that someone else approves:
 *      citizens: name, date of birth, sex, mobile, ABHA → State authority
 *      staff:    name, work email, mobile, designation, HPR ID → their hospital administrator,
 *                or the State authority for State staff, blood centres and hospital administrators.
 *    A new mobile number is first confirmed by OTP.
 *  - A citizen's Aadhaar, once verified, can never be changed. It can be linked once if missing.
 */
export const profileRouter = Router();
export const profileAdminRouter = Router();

const phoneSchema = z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number');
const FIELDS = { CITIZEN: ['name', 'dob', 'sex', 'phone', 'abha'], STAFF: ['name', 'phone', 'email', 'designation', 'hpr'] } as const;
type Field = 'name' | 'dob' | 'sex' | 'phone' | 'abha' | 'email' | 'designation' | 'hpr';
const ALL_FIELDS = ['name', 'dob', 'sex', 'phone', 'abha', 'email', 'designation', 'hpr'] as const;
const LABEL: Record<Field, string> = { name: 'Name', dob: 'Date of birth', sex: 'Sex', phone: 'Mobile number', abha: 'ABHA number', email: 'Work email', designation: 'Designation', hpr: 'HPR ID' };
const COLUMN: Record<Field, string> = { name: 'name', dob: 'dob', sex: 'sex', phone: 'phone', abha: 'abha_id', email: 'email', designation: 'designation', hpr: 'hpr_id' };

const kindOf = (req: Request) => {
  if (!req.user) throw unauthorized();
  return req.user.kind as 'CITIZEN' | 'STAFF';
};
const maskPhone = (p: string | null) => (p ? `${p.slice(0, 2)}••••••${p.slice(-2)}` : null);
const fmtValue = (field: string, v: string | null) => (v === null || v === undefined ? null : field === 'sex' ? ({ M: 'Male', F: 'Female', O: 'Other' } as Record<string, string>)[v] ?? v : field === 'dob' ? String(v).slice(0, 10) : v);

async function profileOf(userId: string) {
  const u = await db.one<any>(
    `SELECT u.id, u.kind, u.name, u.phone, u.email, u.dob::text AS dob, u.sex, u.district, u.address, u.emergency_contact, u.preferred_lang, u.notify_sms, u.abha_id, u.aadhaar_last4,
            u.aadhaar_verified_at, u.identity_verified_at, u.created_at, u.last_login_at, u.designation, u.roles, u.hpr_id, u.hpr_verified, u.mfa_enabled,
            o.name AS org_name, o.type AS org_type, o.district AS org_district
       FROM users u LEFT JOIN organizations o ON o.id = u.org_id WHERE u.id = $1`,
    [userId],
  );
  if (!u) throw notFound('Profile');
  const requests = await db.query<any>(
    `SELECT r.id, r.request_no, r.field, r.old_value, r.new_value, r.reason, r.status, r.review_note, r.created_at, r.reviewed_at, r.reviewer_scope
       FROM profile_change_requests r WHERE r.user_id = $1 ORDER BY r.created_at DESC LIMIT 20`,
    [userId],
  );
  const base = {
    ...u,
    roleLabels: (u.roles as string[]).map((r) => ROLES[r as keyof typeof ROLES] ?? r),
    requests: requests.map((r) => ({ ...r, label: LABEL[r.field as Field], old_value: fmtValue(r.field, r.old_value), new_value: fmtValue(r.field, r.new_value) })),
  };
  if (u.kind === 'STAFF') return { ...base, reviewer: await reviewerFor(u) };
  return {
    ...base,
    aadhaar: u.aadhaar_last4 ? { masked: `XXXX XXXX ${u.aadhaar_last4}`, verifiedAt: u.aadhaar_verified_at, locked: true } : null,
    identityVerified: !!u.identity_verified_at,
  };
}

/** Who approves a staff member's identity changes: their hospital administrator, otherwise the State. */
async function reviewerFor(u: { id: string; roles: string[]; org_type: string | null; org_id?: string } & Record<string, any>): Promise<'ORG' | 'STATE'> {
  if (u.org_type !== 'HOSPITAL' || u.roles.includes('HOSPITAL_ADMIN')) return 'STATE';
  const org = (await db.one<any>('SELECT org_id FROM users WHERE id = $1', [u.id]))?.org_id;
  const admins = (await usersWithRoles(org, ['HOSPITAL_ADMIN'])).filter((x) => x !== u.id);
  return admins.length ? 'ORG' : 'STATE';
}

profileRouter.get('/', requireAuth, async (req, res) => {
  kindOf(req);
  res.json(await profileOf(req.user!.id));
});

/** Everyday details: saved immediately. */
profileRouter.patch('/', requireAuth, async (req, res) => {
  const kind = kindOf(req);
  const id = req.user!.id;
  const b =
    kind === 'CITIZEN'
      ? parse(
          z.object({
            email: z.string().email().max(160).nullable().optional(),
            district: z.string().min(2).max(80).nullable().optional(),
            address: z.string().max(400).nullable().optional(),
            emergencyContact: z.object({ name: z.string().min(2).max(120), relationship: z.string().min(2).max(60), phone: phoneSchema }).nullable().optional(),
            preferredLang: z.enum(['en', 'ta']).optional(),
            notifySms: z.boolean().optional(),
          }).strict(),
          req.body,
        )
      : parse(z.object({ preferredLang: z.enum(['en', 'ta']).optional(), notifySms: z.boolean().optional() }).strict(), req.body);
  const c = b as Record<string, any>;
  if (c.email) {
    const taken = await db.one('SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2', [c.email, id]);
    if (taken) throw conflict('This email is already used by another account');
  }
  const sets: string[] = [];
  const vals: unknown[] = [id];
  const put = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (c.email !== undefined) put('email', c.email ? c.email.toLowerCase() : null);
  if (c.district !== undefined) put('district', c.district);
  if (c.address !== undefined) put('address', c.address);
  if (c.emergencyContact !== undefined) put('emergency_contact', c.emergencyContact ? JSON.stringify(c.emergencyContact) : null);
  if (c.preferredLang !== undefined) put('preferred_lang', c.preferredLang);
  if (c.notifySms !== undefined) put('notify_sms', c.notifySms);
  if (sets.length) await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $1`, vals);
  await audit(actorOf(req), `${kind.toLowerCase()}.profile_updated`, 'user', id, { fields: Object.keys(c) });
  res.json(await profileOf(id));
});

/** Links an Aadhaar to a citizen account that has none. It can never be changed afterwards. */
profileRouter.post('/aadhaar', requireAuth, async (req, res) => {
  if (kindOf(req) !== 'CITIZEN') throw forbidden('Citizen accounts only');
  const id = req.user!.id;
  const b = parse(z.object({ aadhaar: z.string().regex(/^\d{12}$/), consent: z.literal(true, { error: 'Consent to e-KYC is required' }) }), req.body);
  const u = await db.one<any>('SELECT name, aadhaar_token FROM users WHERE id = $1', [id]);
  if (u.aadhaar_token) throw conflict('An Aadhaar is already verified on this account and cannot be changed.');
  const r = await identity.verifyAadhaar(b.aadhaar, u.name);
  if (!r.verified) throw badRequest(r.reason ?? 'Aadhaar verification failed');
  const token = peppered(`aadhaar:${b.aadhaar}`);
  const dup = await db.one('SELECT id FROM users WHERE aadhaar_token = $1 AND id <> $2', [token, id]);
  if (dup) throw conflict('This Aadhaar is already linked to another account');
  await db.query(`UPDATE users SET aadhaar_token = $2, aadhaar_last4 = $3, aadhaar_verified_at = now(), identity_verified_at = coalesce(identity_verified_at, now()) WHERE id = $1`, [id, token, b.aadhaar.slice(-4)]);
  await audit(actorOf(req), 'citizen.aadhaar_linked', 'user', id, {});
  res.json(await profileOf(id));
});

/** Step 1 of a mobile number change: prove the new number is yours. */
profileRouter.post('/phone-otp', requireAuth, async (req, res) => {
  kindOf(req);
  const id = req.user!.id;
  const { phone } = parse(z.object({ phone: phoneSchema }), req.body);
  const taken = await db.one<any>('SELECT id FROM users WHERE phone = $1', [phone]);
  if (taken) throw conflict(taken.id === id ? 'This is already your mobile number' : 'This mobile number is already registered');
  const recent = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM otp_challenges WHERE destination = $1 AND created_at > now() - interval '10 minutes'`, [phone]);
  if ((recent?.n ?? 0) >= 5) throw new HttpError(429, 'Too many OTP requests. Please wait 10 minutes.', 'RATE_LIMITED');
  const code = randomDigits(6);
  await db.query(`INSERT INTO otp_challenges(destination, purpose, code_hash, expires_at) VALUES ($1,'PHONE_CHANGE',$2, now() + interval '10 minutes')`, [phone, peppered(`${id}:${phone}:${code}`)]);
  await sms.send(phone, `${code} is your code to add this number to your Peer Organ India account. If you did not ask for this, ignore it.`);
  res.json({ sent: true, ...(config.devShowOtp ? { devCode: code } : {}) });
});

async function consumePhoneOtp(userId: string, phone: string, code: string) {
  const ch = await db.one<any>(
    `SELECT * FROM otp_challenges WHERE destination = $1 AND purpose = 'PHONE_CHANGE' AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [phone],
  );
  if (!ch) throw unauthorized('The code has expired. Request a new one.');
  if (ch.attempts >= 5) throw unauthorized('Too many wrong attempts. Request a new code.');
  if (ch.code_hash !== peppered(`${userId}:${phone}:${code}`)) {
    await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [ch.id]);
    throw unauthorized('Incorrect code');
  }
  await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [ch.id]);
}

/** Step 2: ask for a change to a verified detail. */
profileRouter.post('/requests', requireAuth, async (req, res) => {
  const kind = kindOf(req);
  const id = req.user!.id;
  const b = parse(
    z.object({ field: z.enum(ALL_FIELDS), value: z.string().min(1).max(160), reason: z.string().min(10).max(500), otp: z.string().regex(/^\d{6}$/).optional() }),
    req.body,
  );
  if (!(FIELDS[kind] as readonly string[]).includes(b.field)) throw badRequest(`Your ${LABEL[b.field].toLowerCase()} cannot be changed here`);
  const u = await db.one<any>(
    `SELECT u.id, u.name, u.phone, u.email, u.dob::text AS dob, u.sex, u.abha_id, u.designation, u.hpr_id, u.identity_verified_at, u.roles, u.org_id, o.type AS org_type
       FROM users u LEFT JOIN organizations o ON o.id = u.org_id WHERE u.id = $1`,
    [id],
  );
  if (kind === 'CITIZEN' && !u.identity_verified_at && b.field !== 'phone') throw badRequest('Verify your identity first; until then you can enter these details directly.');
  let value = b.value.trim();
  if (b.field === 'name' && !/^[\p{L} .'-]{2,120}$/u.test(value)) throw badRequest(kind === 'CITIZEN' ? 'Enter the name as written on your Aadhaar' : 'Enter your name as registered with your council');
  if (b.field === 'dob' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value) > new Date())) throw badRequest('Enter a valid date of birth');
  if (b.field === 'sex' && !['M', 'F', 'O'].includes(value)) throw badRequest('Choose male, female or other');
  if (b.field === 'abha' && !/^\d{2}-\d{4}-\d{4}-\d{4}$/.test(value)) throw badRequest('ABHA number looks like 91-1234-5678-9012');
  if (b.field === 'email') {
    value = value.toLowerCase();
    if (!z.string().email().safeParse(value).success) throw badRequest('Enter a valid email address');
    if (await db.one('SELECT id FROM users WHERE lower(email) = $1 AND id <> $2', [value, id])) throw conflict('This email is already used by another account');
  }
  if (b.field === 'designation' && (value.length < 2 || value.length > 120)) throw badRequest('Enter your designation');
  if (b.field === 'hpr') {
    const v = await identity.verifyHpr(value);
    if (!v.verified) throw badRequest(v.reason ?? 'HPR ID could not be verified');
  }
  if (b.field === 'phone') {
    if (!/^[6-9]\d{9}$/.test(value)) throw badRequest('Enter a 10-digit Indian mobile number');
    if (!b.otp) throw badRequest('Confirm the new number with the code sent to it');
    await consumePhoneOtp(id, value, b.otp);
  }
  const current = { name: u.name, dob: u.dob, sex: u.sex, phone: u.phone, abha: u.abha_id, email: u.email, designation: u.designation, hpr: u.hpr_id }[b.field] ?? null;
  if (String(current ?? '') === value) throw badRequest('That is already the value on your account');
  const open = await db.one('SELECT id FROM profile_change_requests WHERE user_id = $1 AND field = $2 AND status = $3', [id, b.field, 'PENDING']);
  if (open) throw conflict(`You already have a pending request to change your ${LABEL[b.field].toLowerCase()}`);
  const scope = kind === 'STAFF' ? await reviewerFor({ ...u, roles: u.roles }) : 'STATE';
  const r = await db.one<any>(
    `INSERT INTO profile_change_requests(request_no, user_id, field, old_value, new_value, reason, phone_verified, account_kind, org_id, reviewer_scope) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, request_no`,
    [await nextCode('PCR'), id, b.field, current, value, b.reason, b.field === 'phone', kind, u.org_id ?? null, scope],
  );
  await audit(actorOf(req), `${kind.toLowerCase()}.change_requested`, 'profile_change_request', r.id, { field: b.field, scope });
  const note = { type: 'profile', title: `${kind === 'STAFF' ? 'Staff' : 'Citizen'} profile change request ${r.request_no}: ${LABEL[b.field].toLowerCase()}`, link: '/staff/admin/profile-requests' };
  if (scope === 'ORG') await notifyOrgRoles(u.org_id, ['HOSPITAL_ADMIN'], note);
  else await notifyState(note);
  res.status(201).json(await profileOf(id));
});

profileRouter.post('/requests/:id/cancel', requireAuth, async (req, res) => {
  const r = await db.one<any>(`UPDATE profile_change_requests SET status = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND status = 'PENDING' RETURNING id`, [req.params.id, req.user!.id]);
  if (!r) throw notFound('Pending request');
  res.json(await profileOf(req.user!.id));
});

// ===================================================================== review
const isState = (req: Request) => hasPerm(req, 'citizen.records');
const isHospitalAdmin = (req: Request) => req.user!.roles.includes('HOSPITAL_ADMIN');
function canReview(req: Request, r: { reviewer_scope: string; org_id: string | null; user_id: string }) {
  if (r.user_id === req.user!.id) return false;
  if (isState(req)) return true;
  return isHospitalAdmin(req) && r.reviewer_scope === 'ORG' && r.org_id === req.user!.orgId;
}

profileAdminRouter.get('/', requireAuth, requireStaff, async (req, res) => {
  if (!isState(req) && !isHospitalAdmin(req)) throw forbidden();
  const status = parse(z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']).default('PENDING') }), req.query).status;
  const rows = await db.query<any>(
    `SELECT r.*, u.name AS person_name, u.phone AS person_phone, u.email AS person_email, u.designation AS person_designation, u.aadhaar_last4, u.created_at AS account_created,
            o.name AS org_name, rv.name AS reviewed_by_name,
            (SELECT count(*)::int FROM profile_change_requests x WHERE x.user_id = r.user_id AND x.status = 'APPROVED') AS approved_before
       FROM profile_change_requests r JOIN users u ON u.id = r.user_id LEFT JOIN organizations o ON o.id = r.org_id LEFT JOIN users rv ON rv.id = r.reviewed_by
      WHERE ($1 = 'ALL' OR r.status = $1) AND ($2::boolean OR (r.reviewer_scope = 'ORG' AND r.org_id = $3)) AND r.user_id <> $4
      ORDER BY r.status = 'PENDING' DESC, r.created_at DESC LIMIT 200`,
    [status, isState(req), req.user!.orgId, req.user!.id],
  );
  res.json(rows.map((r) => ({ ...r, label: LABEL[r.field as Field], person_phone: maskPhone(r.person_phone), old_value: fmtValue(r.field, r.old_value), new_value: fmtValue(r.field, r.new_value) })));
});

profileAdminRouter.post('/:id/decide', requireAuth, requireStaff, async (req, res) => {
  const b = parse(z.object({ approve: z.boolean(), note: z.string().max(500).optional() }), req.body);
  if (!b.approve && (!b.note || b.note.length < 5)) throw badRequest('Give a reason when rejecting');
  const out = await db.tx(async () => {
    const r = await db.one<any>(`SELECT * FROM profile_change_requests WHERE id = $1 FOR UPDATE`, [req.params.id]);
    if (!r) throw notFound('Request');
    if (!canReview(req, r)) throw forbidden(r.user_id === req.user!.id ? 'You cannot approve your own request' : 'This request is reviewed by someone else');
    if (r.status !== 'PENDING') throw conflict(`This request is already ${r.status.toLowerCase()}`);
    if (b.approve) {
      const field = r.field as Field;
      const unique = { phone: 'phone', abha: 'abha_id', email: 'email', hpr: 'hpr_id' } as Partial<Record<Field, string>>;
      if (unique[field]) {
        const taken = await db.one(`SELECT id FROM users WHERE ${unique[field]} = $1 AND id <> $2`, [r.new_value, r.user_id]);
        if (taken) throw conflict(`That ${LABEL[field].toLowerCase()} now belongs to another account; reject this request`);
      }
      await db.query(`UPDATE users SET ${COLUMN[field]} = $2 WHERE id = $1`, [r.user_id, r.new_value]);
      if (field === 'hpr') await db.query(`UPDATE users SET hpr_verified = $2 WHERE id = $1`, [r.user_id, (await identity.verifyHpr(r.new_value)).verified]);
      // A new mobile number or sign-in email signs the person out everywhere.
      if (field === 'phone' || field === 'email') await db.query(`DELETE FROM sessions WHERE user_id = $1`, [r.user_id]);
    }
    await db.query(`UPDATE profile_change_requests SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1`, [r.id, b.approve ? 'APPROVED' : 'REJECTED', b.note ?? null, req.user!.id]);
    return r;
  });
  const kind = String(out.account_kind).toLowerCase();
  await audit(actorOf(req), b.approve ? `${kind}.change_approved` : `${kind}.change_rejected`, 'profile_change_request', out.id, { field: out.field });
  await notifyUsers([out.user_id], {
    type: 'profile',
    severity: b.approve ? 'info' : 'warning',
    title: b.approve ? `Your ${LABEL[out.field as Field].toLowerCase()} has been updated` : `Your request to change your ${LABEL[out.field as Field].toLowerCase()} was not approved`,
    body: b.note,
    link: out.account_kind === 'STAFF' ? '/staff/profile' : '/me?tab=profile',
  });
  res.json({ ok: true });
});
