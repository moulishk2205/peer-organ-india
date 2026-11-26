import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { nextCode } from '../lib/ids.js';
import { peppered } from '../lib/crypto.js';
import { actorOf, assertOrgAccess, isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { BLOOD_GROUPS, NEAR_RELATIVES, aboCompatible, ageYears, requiredLivingDocs, virtualCrossmatch, hlaMismatches, DOC_TYPES } from '../domain/medical.js';
import { isValidAadhaar } from '../integrations/index.js';
import { raiseFlag, hasOpenHighFlags } from '../services/flags.js';
import { notifyOrgRoles, notifyState, notifyUsers } from '../notify/notify.js';
import { solveExchange, type ExchangePair } from '../allocation/exchange.js';
import { predictGraft } from '../ai/features.js';
import { requestApproval } from '../services/approvals.js';
import { drafts, draftUpdate } from '../services/citizenUpdates.js';

export const livingRouter = Router();
export const exchangeRouter = Router();
livingRouter.use(requireStaff);
exchangeRouter.use(requireStaff);

const hla = z.object({ A: z.array(z.string()).max(2).optional(), B: z.array(z.string()).max(2).optional(), DR: z.array(z.string()).max(2).optional() });

async function loadPair(id: string) {
  const p = await db.one<any>(
    `SELECT lp.*, r.registry_id, r.name AS recipient_name, r.blood_group AS recipient_blood_group, r.hla AS recipient_hla, r.unacceptable_antigens, r.dob AS recipient_dob, r.sex AS recipient_sex,
            r.nationality AS recipient_nationality, r.cpra, r.weight_kg AS recipient_weight, o.name AS hospital_name
       FROM living_pairs lp JOIN recipients r ON r.id = lp.recipient_id JOIN organizations o ON o.id = lp.hospital_id WHERE lp.id = $1`,
    [id],
  );
  if (!p) throw notFound('Living donor pair');
  return p;
}

function compatibility(p: any) {
  const abo = aboCompatible(p.donor_blood_group, p.recipient_blood_group);
  const xm = virtualCrossmatch(p.donor_hla ?? {}, p.unacceptable_antigens ?? []);
  const mm = hlaMismatches(p.donor_hla ?? {}, p.recipient_hla ?? {});
  return { abo, virtualCrossmatchPositive: xm.positive, conflicts: xm.conflicts, mismatches: mm, compatible: abo && !xm.positive };
}

/** Rule-based anti-trafficking screen for living donation (THOTA prohibits commercial dealings). */
async function screenPair(p: any) {
  const donorAge = ageYears(p.donor_dob);
  if (p.relation_category === 'OTHER') await raiseFlag('living_pair', p.id, 'UNRELATED_DONOR', 'MEDIUM', 'Donor is not a near relative or spouse: Authorisation Committee must establish affection/attachment and absence of payment.');
  if (p.donor_nationality !== 'IN' || p.recipient_nationality !== 'IN') await raiseFlag('living_pair', p.id, 'FOREIGN_NATIONAL', 'MEDIUM', 'Foreign national involved: embassy certificate and committee approval required.');
  if (donorAge < 21) await raiseFlag('living_pair', p.id, 'YOUNG_DONOR', 'MEDIUM', `Donor is ${donorAge}: confirm voluntariness and capacity.`);
  if (p.donor_aadhaar_token) {
    const other = await db.query<any>(`SELECT pair_no, hospital_id FROM living_pairs WHERE donor_aadhaar_token = $1 AND id <> $2`, [p.donor_aadhaar_token, p.id]);
    if (other.length) await raiseFlag('living_pair', p.id, 'REPEAT_DONOR', 'HIGH', `Same donor identity appears in other pair(s): ${other.map((o) => o.pair_no).join(', ')}. Possible organ trade.`);
  }
  if (p.donor_phone) {
    const n = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM living_pairs WHERE donor_phone = $1 AND id <> $2`, [p.donor_phone, p.id]);
    if ((n?.n ?? 0) > 0) await raiseFlag('living_pair', p.id, 'SHARED_CONTACT', 'MEDIUM', 'Donor phone number is shared with another pair.');
  }
}

livingRouter.get('/pairs', requirePerm('living.manage', 'committee.decide', 'exchange.run'), async (req, res) => {
  const rows = await db.query(
    `SELECT lp.id, lp.pair_no, lp.status, lp.relationship, lp.relation_category, lp.donor_name, lp.donor_blood_group, lp.compatibility, lp.created_at, lp.hospital_id,
            r.registry_id, r.name AS recipient_name, r.blood_group AS recipient_blood_group, o.name AS hospital_name,
            (SELECT count(*)::int FROM risk_flags f WHERE f.entity_id = lp.id AND f.resolved_at IS NULL) AS open_flags
       FROM living_pairs lp JOIN recipients r ON r.id = lp.recipient_id JOIN organizations o ON o.id = lp.hospital_id
      WHERE ($1::boolean OR lp.hospital_id = $2) ORDER BY lp.created_at DESC`,
    [isStateWide(req) || req.user!.roles.includes('AUTH_COMMITTEE'), req.user!.orgId],
  );
  res.json(rows);
});

livingRouter.post('/pairs', requirePerm('living.manage'), async (req, res) => {
  const b = parse(
    z.object({
      recipientId: z.string().uuid(),
      donorName: z.string().min(2).max(120),
      donorDob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      donorSex: z.enum(['M', 'F', 'O']),
      donorPhone: z.string().regex(/^[6-9]\d{9}$/).optional(),
      donorBloodGroup: z.enum(BLOOD_GROUPS),
      donorHla: hla.prefault({}),
      donorWeightKg: z.number().optional(),
      donorNationality: z.string().length(2).default('IN'),
      donorAadhaar: z.string().regex(/^\d{12}$/).optional(),
      donorClinical: z.object({ egfr: z.number().optional(), diabetes: z.boolean().optional(), hypertension: z.boolean().optional(), bmi: z.number().optional() }).prefault({}),
      relationship: z.string().min(2).max(40).transform((s) => s.toUpperCase()),
    }),
    req.body,
  );
  const r = await db.one<any>('SELECT * FROM recipients WHERE id = $1', [b.recipientId]);
  if (!r) throw notFound('Recipient');
  if (r.hospital_id !== req.user!.orgId) throw forbidden('Recipient belongs to another hospital');
  if (ageYears(b.donorDob) < 18) throw badRequest('Living donors must be adults (18+)');
  if (b.donorAadhaar && !isValidAadhaar(b.donorAadhaar)) throw badRequest('Invalid donor Aadhaar number');
  const category = b.relationship === 'SPOUSE' || b.relationship === 'WIFE' || b.relationship === 'HUSBAND' ? 'SPOUSE' : (NEAR_RELATIVES as readonly string[]).includes(b.relationship) ? 'NEAR_RELATIVE' : 'OTHER';
  const p = await db.one<any>(
    `INSERT INTO living_pairs(pair_no, hospital_id, recipient_id, organ, donor_name, donor_dob, donor_sex, donor_phone, donor_blood_group, donor_hla, donor_weight_kg, donor_nationality, donor_aadhaar_token, donor_clinical, relationship, relation_category, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [await nextCode('LP'), req.user!.orgId, r.id, r.organ, b.donorName, b.donorDob, b.donorSex, b.donorPhone ?? null, b.donorBloodGroup, JSON.stringify(b.donorHla), b.donorWeightKg ?? null, b.donorNationality, b.donorAadhaar ? peppered(`aadhaar:${b.donorAadhaar}`) : null, JSON.stringify(b.donorClinical), b.relationship, category, req.user!.id],
  );
  const full = await loadPair(p.id);
  const compat = compatibility(full);
  await db.query('UPDATE living_pairs SET compatibility = $2 WHERE id = $1', [p.id, JSON.stringify(compat)]);
  await screenPair(full);
  await audit(actorOf(req), 'living.pair_created', 'living_pair', p.id, { category, compatible: compat.compatible });
  res.status(201).json({ id: p.id, category, compatibility: compat, requiredDocuments: requiredLivingDocs(category, b.donorNationality !== 'IN' || r.nationality !== 'IN').map((d) => ({ type: d, label: DOC_TYPES[d] })) });
});

livingRouter.get('/pairs/:id', requirePerm('living.manage', 'committee.decide', 'exchange.run'), async (req, res) => {
  const p = await loadPair(String(req.params.id));
  if (!req.user!.roles.includes('AUTH_COMMITTEE')) await assertOrgAccess(req, p.hospital_id, 'living_pair', p.id);
  const hearings = await db.query('SELECT * FROM committee_hearings WHERE pair_id = $1 ORDER BY scheduled_at DESC', [p.id]);
  const docs = await db.query<any>(`SELECT id, doc_type, status, filename, uploaded_at FROM documents WHERE entity_type = 'living_pair' AND entity_id = $1`, [p.id]);
  const flags = await db.query('SELECT * FROM risk_flags WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at DESC', ['living_pair', p.id]);
  const required = requiredLivingDocs(p.relation_category, p.donor_nationality !== 'IN' || p.recipient_nationality !== 'IN');
  const verified = new Set(docs.filter((d) => d.status === 'VERIFIED').map((d) => d.doc_type));
  delete p.donor_aadhaar_token;
  const ai = predictGraft('KIDNEY', { age: ageYears(p.donor_dob), sex: p.donor_sex, bloodGroup: p.donor_blood_group, hla: p.donor_hla, weightKg: p.donor_weight_kg, creatinine: 0.9, diabetes: p.donor_clinical?.diabetes, hypertension: p.donor_clinical?.hypertension }, { age: ageYears(p.recipient_dob), sex: p.recipient_sex, bloodGroup: p.recipient_blood_group, hla: p.recipient_hla, cpra: p.cpra, weightKg: p.recipient_weight }, 1);
  res.json({ ...p, hearings, documents: docs, flags, requiredDocuments: required.map((d) => ({ type: d, label: DOC_TYPES[d], verified: verified.has(d) })), ai });
});

livingRouter.post('/pairs/:id/hearing', requirePerm('living.manage'), async (req, res) => {
  const p = await loadPair(String(req.params.id));
  await assertOrgAccess(req, p.hospital_id, 'living_pair', p.id);
  const b = parse(z.object({ scheduledAt: z.string().datetime({ offset: true }), venue: z.string().min(2).max(200) }), req.body);
  const docs = await db.query<any>(`SELECT doc_type FROM documents WHERE entity_type = 'living_pair' AND entity_id = $1 AND status = 'VERIFIED'`, [p.id]);
  const have = new Set(docs.map((d) => d.doc_type));
  const missing = requiredLivingDocs(p.relation_category, p.donor_nationality !== 'IN' || p.recipient_nationality !== 'IN').filter((d) => !have.has(d));
  if (missing.length) throw badRequest('Verify all required documents before scheduling the Authorisation Committee', missing.map((d) => DOC_TYPES[d]));
  const h = await db.one<any>('INSERT INTO committee_hearings(pair_id, scheduled_at, venue) VALUES ($1,$2,$3) RETURNING id', [p.id, b.scheduledAt, b.venue]);
  await db.query(`UPDATE living_pairs SET status = 'COMMITTEE_SCHEDULED', updated_at = now() WHERE id = $1`, [p.id]);
  await audit(actorOf(req), 'living.hearing_scheduled', 'living_pair', p.id, { hearingId: h.id, at: b.scheduledAt });
  const committee = await db.query<{ id: string }>(`SELECT id FROM users WHERE 'AUTH_COMMITTEE' = ANY(roles) AND status = 'ACTIVE'`);
  await notifyUsers(committee.map((c) => c.id), { type: 'committee', severity: 'info', title: `Authorisation Committee hearing ${p.pair_no}`, body: new Date(b.scheduledAt).toLocaleString('en-IN'), link: `/staff/living/${p.id}` });
  res.status(201).json(h);
});

/** Authorisation Committee decision. At least three members must be recorded as present. */
livingRouter.post('/hearings/:id/decision', requirePerm('committee.decide'), async (req, res) => {
  const b = parse(z.object({ decision: z.enum(['APPROVED', 'REJECTED', 'DEFERRED']), notes: z.string().min(10).max(3000), members: z.array(z.string().uuid()).min(3), videoRef: z.string().max(300).optional() }), req.body);
  const h = await db.one<any>('SELECT * FROM committee_hearings WHERE id = $1', [req.params.id]);
  if (!h) throw notFound('Hearing');
  if (h.decision && h.decision !== 'DEFERRED') throw conflict('Decision already recorded');
  if (!b.members.includes(req.user!.id)) throw forbidden('You must be one of the members present');
  const members = await db.query<any>(`SELECT id FROM users WHERE id = ANY($1) AND 'AUTH_COMMITTEE' = ANY(roles)`, [b.members]);
  if (members.length < 3) throw badRequest('At least three Authorisation Committee members must be present');
  const p = await loadPair(h.pair_id);
  if (b.decision === 'APPROVED' && (await hasOpenHighFlags('living_pair', p.id))) throw conflict('Resolve HIGH integrity flags before approval');
  if (b.decision === 'APPROVED' && p.relation_category === 'OTHER' && !b.videoRef) throw badRequest('Video recording reference is mandatory for unrelated donors');
  await db.tx(async () => {
    await db.query(`UPDATE committee_hearings SET decision = $2, decision_notes = $3, members = $4, video_ref = $5, decided_by = $6, decided_at = now() WHERE id = $1`, [h.id, b.decision, b.notes, b.members, b.videoRef ?? null, req.user!.id]);
    const status = b.decision === 'APPROVED' ? 'APPROVED' : b.decision === 'REJECTED' ? 'REJECTED' : 'DOCS_PENDING';
    await db.query('UPDATE living_pairs SET status = $2, updated_at = now() WHERE id = $1', [p.id, status]);
  });
  await audit(actorOf(req), 'living.committee_decision', 'living_pair', p.id, { decision: b.decision, members: b.members });
  await drafts.committeeDecision(p.id, p.recipient_id, p.hospital_id, b.decision);
  await notifyOrgRoles(p.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], { type: 'committee', severity: 'warning', title: `Committee ${b.decision.toLowerCase()} pair ${p.pair_no}`, link: `/staff/living/${p.id}` });
  res.json({ ok: true });
});

/** Approved but incompatible pairs can opt into the state paired-exchange pool. */
livingRouter.post('/pairs/:id/exchange', requirePerm('living.manage'), async (req, res) => {
  const p = await loadPair(String(req.params.id));
  await assertOrgAccess(req, p.hospital_id, 'living_pair', p.id);
  const { join } = parse(z.object({ join: z.boolean() }), req.body);
  if (join) {
    if (p.status !== 'APPROVED') throw conflict('Only committee-approved pairs can join the exchange pool');
    if (p.organ !== 'KIDNEY') throw badRequest('Paired exchange is available for kidneys');
    await db.query(`UPDATE living_pairs SET status = 'IN_EXCHANGE_POOL', updated_at = now() WHERE id = $1`, [p.id]);
  } else {
    if (p.status !== 'IN_EXCHANGE_POOL') throw conflict('Pair is not in the pool');
    await db.query(`UPDATE living_pairs SET status = 'APPROVED', updated_at = now() WHERE id = $1`, [p.id]);
  }
  await audit(actorOf(req), join ? 'exchange.joined' : 'exchange.left', 'living_pair', p.id);
  res.json({ ok: true });
});

livingRouter.post('/pairs/:id/transplanted', requirePerm('outcome.record'), async (req, res) => {
  const p = await loadPair(String(req.params.id));
  await assertOrgAccess(req, p.hospital_id, 'living_pair', p.id);
  if (!['APPROVED', 'EXCHANGE_MATCHED'].includes(p.status)) throw conflict('Pair is not approved for surgery');
  await db.tx(async () => {
    await db.query(`UPDATE living_pairs SET status = 'TRANSPLANTED', updated_at = now() WHERE id = $1`, [p.id]);
    await db.query(`UPDATE recipients SET status = 'TRANSPLANTED', status_reason = 'Living donor transplant', updated_at = now() WHERE id = $1`, [p.recipient_id]);
  });
  await audit(actorOf(req), 'living.transplanted', 'living_pair', p.id);
  await draftUpdate({
    audience: 'LIVING_DONOR', entityId: p.id, hospitalId: p.hospital_id, kind: 'MILESTONE', trigger: 'donated',
    title: 'Thank you — your donation is complete',
    body: 'Your surgery has been recorded. Lifelong annual check-ups (blood pressure, kidney function, urine protein) keep you healthy. Avoid painkillers such as ibuprofen without medical advice, stay hydrated, and contact your hospital if you notice swelling, fever or reduced urine.',
  });
  res.json({ ok: true });
});

// ---------------- Paired exchange (state-wide) ----------------
async function poolPairs(): Promise<(ExchangePair & { donorSex: string; recipientSex: string; cpra: number })[]> {
  const rows = await db.query<any>(
    `SELECT lp.*, r.blood_group AS rbg, r.hla AS rhla, r.unacceptable_antigens AS rua, r.dob AS rdob, r.sex AS rsex, r.cpra FROM living_pairs lp JOIN recipients r ON r.id = lp.recipient_id WHERE lp.status = 'IN_EXCHANGE_POOL'`,
  );
  return rows.map((r) => ({
    id: r.id, pairNo: r.pair_no, hospitalId: r.hospital_id, donorBloodGroup: r.donor_blood_group, donorHla: r.donor_hla, donorAge: ageYears(r.donor_dob), donorSex: r.donor_sex,
    recipientBloodGroup: r.rbg, recipientHla: r.rhla, recipientUnacceptable: r.rua ?? [], recipientAge: ageYears(r.rdob), recipientSex: r.rsex, cpra: r.cpra,
  }));
}

exchangeRouter.get('/pool', requirePerm('exchange.run', 'living.manage'), async (req, res) => {
  const pairs = await poolPairs();
  const visible = isStateWide(req) ? pairs : pairs.filter((p) => p.hospitalId === req.user!.orgId);
  res.json({ total: pairs.length, pairs: visible.map(({ donorHla, recipientHla, recipientUnacceptable, ...p }) => p) });
});

exchangeRouter.get('/runs', requirePerm('exchange.run', 'living.manage'), async (_req, res) => {
  res.json(await db.query('SELECT e.*, u.name AS created_by_name FROM exchange_runs e LEFT JOIN users u ON u.id = e.created_by ORDER BY created_at DESC LIMIT 20'));
});

exchangeRouter.post('/run', requirePerm('exchange.run'), async (req, res) => {
  const pairs = await poolPairs();
  if (pairs.length < 2) throw badRequest('At least two pairs are needed in the pool');
  const byId = new Map(pairs.map((p) => [p.id, p]));
  const result = solveExchange(pairs, (d, r) => {
    const dd = byId.get(d.id)!;
    const rr = byId.get(r.id)!;
    const ai = predictGraft('KIDNEY', { age: dd.donorAge, sex: dd.donorSex, bloodGroup: dd.donorBloodGroup, hla: dd.donorHla, creatinine: 0.9 }, { age: rr.recipientAge, sex: rr.recipientSex, bloodGroup: rr.recipientBloodGroup, hla: rr.recipientHla, cpra: rr.cpra }, 1.5);
    return ai?.probability ?? 0.9;
  });
  const run = await db.one<any>('INSERT INTO exchange_runs(created_by, pool_size, cycles, stats) VALUES ($1,$2,$3,$4) RETURNING *', [req.user!.id, pairs.length, JSON.stringify(result.cycles), JSON.stringify(result.stats)]);
  await audit(actorOf(req), 'exchange.run', 'exchange_run', run.id, result.stats);
  let approval = null;
  if (result.cycles.length) approval = await requestApproval(req, { actionType: 'EXCHANGE_APPROVE', entityType: 'exchange_run', entityId: run.id, orgScope: null, payload: { transplants: result.stats.transplants }, summary: `Approve paired exchange: ${result.cycles.length} cycle(s), ${result.stats.transplants} transplants` });
  else await notifyState({ type: 'exchange', title: 'Exchange run found no feasible cycles', link: '/staff/exchange' });
  res.status(201).json({ run, approval });
});
