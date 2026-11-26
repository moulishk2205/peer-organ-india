import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, notFound, parse } from '../lib/errors.js';
import { nextCode } from '../lib/ids.js';
import { actorOf, assertOrgAccess, isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { BLOOD_GROUPS, ORGANS, ageYears, meldNa, yearsSince } from '../domain/medical.js';
import { carePreferencesSchema } from './citizen.js';
import { flagRecipient } from '../services/flags.js';
import { drafts } from '../services/citizenUpdates.js';

export const recipientRouter = Router();
recipientRouter.use(requireStaff);

const hlaSchema = z.object({ A: z.array(z.string().max(10)).max(2).optional(), B: z.array(z.string().max(10)).max(2).optional(), DR: z.array(z.string().max(10)).max(2).optional() });

const recipientSchema = z.object({
  organ: z.enum(ORGANS),
  name: z.string().min(2).max(120),
  sex: z.enum(['M', 'F', 'O']),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  phone: z.string().regex(/^[6-9]\d{9}$/).optional().nullable(),
  abhaId: z.string().regex(/^\d{2}-\d{4}-\d{4}-\d{4}$/).optional().nullable(),
  district: z.string().max(80).optional().nullable(),
  nationality: z.string().length(2).default('IN'),
  bloodGroup: z.enum(BLOOD_GROUPS),
  hla: hlaSchema.prefault({}),
  unacceptableAntigens: z.array(z.string().max(10)).max(100).default([]),
  cpra: z.number().int().min(0).max(100).default(0),
  heightCm: z.number().min(30).max(230).optional().nullable(),
  weightKg: z.number().min(2).max(250).optional().nullable(),
  listingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dialysisStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  urgency: z
    .object({
      meld: z.number().int().min(6).max(40).optional(),
      status: z.string().max(20).optional(),
      labs: z.object({ bilirubin: z.number(), inr: z.number(), creatinine: z.number(), sodium: z.number() }).optional(),
    })
    .prefault({}),
  clinical: z.object({ diabetes: z.boolean().optional(), prevTransplants: z.number().int().min(0).max(5).optional(), priorLivingDonor: z.boolean().optional(), notes: z.string().max(1000).optional() }).prefault({}),
  consents: z.object({ hcvPositiveDonor: z.boolean().optional(), hbvPositiveDonor: z.boolean().optional(), dataSharing: z.boolean().optional() }).prefault({}),
  carePreferences: carePreferencesSchema.prefault({}),
});

function normaliseUrgency(organ: string, u: any) {
  const out = { ...u };
  if (organ === 'LIVER' && u.labs && !u.meld) out.meld = meldNa(u.labs.bilirubin, u.labs.inr, u.labs.creatinine, u.labs.sodium);
  return out;
}

recipientRouter.get('/', requirePerm('recipient.read'), async (req, res) => {
  const q = req.query as Record<string, string>;
  const params: unknown[] = [];
  const where: string[] = [];
  if (!isStateWide(req)) {
    params.push(req.user!.orgId);
    where.push(`r.hospital_id = $${params.length}`);
  } else if (q.hospitalId) {
    params.push(q.hospitalId);
    where.push(`r.hospital_id = $${params.length}`);
  }
  if (q.organ) {
    params.push(q.organ);
    where.push(`r.organ = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    where.push(`r.status = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(r.name ILIKE $${params.length} OR r.registry_id ILIKE $${params.length})`);
  }
  const rows = await db.query<any>(
    `SELECT r.id, r.registry_id, r.organ, r.name, r.sex, r.dob, r.blood_group, r.cpra, r.status, r.listing_date, r.dialysis_start, r.urgency, r.hospital_id, o.name AS hospital_name, r.updated_at
       FROM recipients r JOIN organizations o ON o.id = r.hospital_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.status = 'ACTIVE' DESC, r.listing_date LIMIT 500`,
    params,
  );
  res.json(rows.map((r) => ({ ...r, age: ageYears(r.dob), waitingYears: +yearsSince(r.dialysis_start ?? r.listing_date).toFixed(1) })));
});

recipientRouter.post('/', requirePerm('recipient.write'), async (req, res) => {
  const b = parse(recipientSchema, req.body);
  if (!req.user!.orgId) throw badRequest('Patients are listed by their transplant hospital');
  const hospital = await db.one<any>('SELECT capabilities FROM organizations WHERE id = $1', [req.user!.orgId]);
  if (!hospital?.capabilities?.transplant_organs?.includes(b.organ)) throw badRequest(`Your hospital is not registered to transplant ${b.organ.toLowerCase()}`);
  if (b.organ === 'LIVER' && !b.urgency.meld && !b.urgency.labs && b.urgency.status !== 'SUPER_URGENT') throw badRequest('Liver listing requires MELD (or labs to compute MELD-Na)');
  const dup = await db.one<any>(`SELECT registry_id FROM recipients WHERE organ = $1 AND status IN ('ACTIVE','ON_HOLD') AND ((abha_id IS NOT NULL AND abha_id = $2) OR (phone IS NOT NULL AND phone = $3 AND name ILIKE $4))`, [
    b.organ,
    b.abhaId ?? null,
    b.phone ?? null,
    b.name,
  ]);
  const row = await db.one<any>(
    `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, phone, abha_id, district, nationality, blood_group, hla, unacceptable_antigens, cpra,
                            height_cm, weight_kg, listing_date, dialysis_start, urgency, clinical, consents, care_preferences, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,coalesce($17::date, current_date),$18,$19,$20,$21,$22,$23) RETURNING *`,
    [
      await nextCode('RC'), req.user!.orgId, b.organ, b.name, b.sex, b.dob, b.phone ?? null, b.abhaId ?? null, b.district ?? null, b.nationality, b.bloodGroup,
      JSON.stringify(b.hla), b.unacceptableAntigens.map((x) => x.toUpperCase()), b.cpra, b.heightCm ?? null, b.weightKg ?? null, b.listingDate ?? null, b.dialysisStart ?? null,
      JSON.stringify(normaliseUrgency(b.organ, b.urgency)), JSON.stringify(b.clinical), JSON.stringify(b.consents), JSON.stringify(b.carePreferences), req.user!.id,
    ],
  );
  await audit(actorOf(req), 'recipient.listed', 'recipient', row.id, { registryId: row.registry_id, organ: b.organ });
  if (dup) await flagRecipient(row.id, 'DUPLICATE_LISTING', 'MEDIUM', `Possible duplicate of active listing ${dup.registry_id} (same ABHA/phone). Multiple listing must be declared.`);
  if (b.nationality !== 'IN') await flagRecipient(row.id, 'FOREIGN_NATIONAL', 'LOW', 'Foreign national listed for deceased-donor organ; verify eligibility under state policy.');
  res.status(201).json(row);
});

recipientRouter.get('/:id', requirePerm('recipient.read'), async (req, res) => {
  const r = await db.one<any>('SELECT r.*, o.name AS hospital_name FROM recipients r JOIN organizations o ON o.id = r.hospital_id WHERE r.id = $1', [req.params.id]);
  if (!r) throw notFound('Recipient');
  await assertOrgAccess(req, r.hospital_id, 'recipient', r.id);
  const offers = await db.query(
    `SELECT o.id, o.status, o.sent_at, o.responded_at, o.decline_code, co.organ, dc.case_no
       FROM offers o JOIN case_organs co ON co.id = o.case_organ_id JOIN donor_cases dc ON dc.id = co.case_id WHERE o.recipient_id = $1 ORDER BY o.sent_at DESC`,
    [r.id],
  );
  const outcomes = await db.query('SELECT * FROM outcomes WHERE recipient_id = $1 ORDER BY followup_day', [r.id]);
  const history = await db.query(`SELECT ts, action, data FROM audit_log WHERE entity_type = 'recipient' AND entity_id = $1 ORDER BY seq DESC LIMIT 50`, [r.id]);
  res.json({ ...r, age: ageYears(r.dob), waitingYears: +yearsSince(r.dialysis_start ?? r.listing_date).toFixed(1), offers, outcomes, history });
});

recipientRouter.patch('/:id', requirePerm('recipient.write'), async (req, res) => {
  const r = await db.one<any>('SELECT * FROM recipients WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Recipient');
  await assertOrgAccess(req, r.hospital_id, 'recipient', r.id);
  const b = parse(recipientSchema.partial().omit({ organ: true }), req.body);
  const map: Record<string, [string, (v: any) => unknown]> = {
    name: ['name', (v) => v], phone: ['phone', (v) => v], abhaId: ['abha_id', (v) => v], district: ['district', (v) => v], bloodGroup: ['blood_group', (v) => v],
    hla: ['hla', (v) => JSON.stringify(v)], unacceptableAntigens: ['unacceptable_antigens', (v: string[]) => v.map((x) => x.toUpperCase())], cpra: ['cpra', (v) => v],
    heightCm: ['height_cm', (v) => v], weightKg: ['weight_kg', (v) => v], dialysisStart: ['dialysis_start', (v) => v], urgency: ['urgency', (v) => JSON.stringify(normaliseUrgency(r.organ, v))],
    clinical: ['clinical', (v) => JSON.stringify(v)], consents: ['consents', (v) => JSON.stringify(v)], carePreferences: ['care_preferences', (v) => JSON.stringify(v)], sex: ['sex', (v) => v], dob: ['dob', (v) => v],
  };
  const sets: string[] = [];
  const params: unknown[] = [r.id];
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined || !map[k]) continue;
    params.push(map[k][1](v));
    sets.push(`${map[k][0]} = $${params.length}`);
  }
  if (!sets.length) throw badRequest('Nothing to update');
  const row = await db.one(`UPDATE recipients SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, params);
  await audit(actorOf(req), 'recipient.updated', 'recipient', r.id, { fields: Object.keys(b) });
  res.json(row);
});

recipientRouter.post('/:id/status', requirePerm('recipient.write'), async (req, res) => {
  const b = parse(z.object({ status: z.enum(['ACTIVE', 'ON_HOLD', 'REMOVED', 'DECEASED']), reason: z.string().min(3).max(300) }), req.body);
  const r = await db.one<any>('SELECT * FROM recipients WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Recipient');
  await assertOrgAccess(req, r.hospital_id, 'recipient', r.id);
  if (r.status === 'TRANSPLANTED' && b.status === 'ACTIVE') throw badRequest('Re-listing after transplant requires a new listing');
  await db.query('UPDATE recipients SET status = $2, status_reason = $3, updated_at = now() WHERE id = $1', [r.id, b.status, b.reason]);
  await audit(actorOf(req), 'recipient.status', 'recipient', r.id, { from: r.status, to: b.status, reason: b.reason });
  if (b.status === 'ON_HOLD' || b.status === 'ACTIVE') await drafts.recipientStatus(r.id, r.hospital_id, b.status);
  res.json({ ok: true });
});
