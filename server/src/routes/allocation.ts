import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { actorOf, assertOrgAccess, isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { getActivePolicy, previewRanking, recordCrossmatch, respondToOffer, runAllocation, buildContext, loadCandidates } from '../allocation/service.js';
import { policySchema, DEFAULT_POLICY } from '../allocation/policy.js';
import { requestApproval } from '../services/approvals.js';
import { DECLINE_CODES, BLOOD_GROUPS, ORGANS, aboCompatible, ageYears, hlaMismatches, virtualCrossmatch, yearsSince } from '../domain/medical.js';
import { predictGraft, predictNonUtilization, FEATURE_LABELS } from '../ai/features.js';
import { models } from '../ai/model.js';
import { buildInsights } from '../ai/insights.js';
import { estimate, hoursSince } from '../domain/logistics.js';

export const allocationRouter = Router();
export const offerRouter = Router();
export const compatRouter = Router();
export const policyRouter = Router();
allocationRouter.use(requireStaff);
offerRouter.use(requireStaff);
compatRouter.use(requireStaff);
policyRouter.use(requireStaff);

async function organAccess(req: any, organId: string) {
  const o = await db.one<any>('SELECT co.*, dc.hospital_id AS donor_hospital_id, dc.case_no FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE co.id = $1', [organId]);
  if (!o) throw notFound('Organ');
  await assertOrgAccess(req, o.donor_hospital_id, 'donor_case', o.case_id);
  return o;
}

allocationRouter.post('/organs/:id/run', requirePerm('allocation.run'), async (req, res) => {
  await organAccess(req, String(req.params.id));
  res.json(await runAllocation(String(req.params.id), actorOf(req)));
});

allocationRouter.get('/organs/:id/preview', requirePerm('allocation.run'), async (req, res) => {
  await organAccess(req, String(req.params.id));
  res.json(await previewRanking(String(req.params.id)));
});

allocationRouter.get('/organs/:id/run', requirePerm('allocation.run'), async (req, res) => {
  await organAccess(req, String(req.params.id));
  const run = await db.one('SELECT * FROM allocation_runs WHERE case_organ_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
  res.json(run);
});

/** Discarding an organ is irreversible → needs a second person's approval. */
allocationRouter.post('/organs/:id/discard', requirePerm('allocation.run'), async (req, res) => {
  const o = await organAccess(req, String(req.params.id));
  const { reason } = parse(z.object({ reason: z.string().min(10).max(500) }), req.body);
  if (['TRANSPLANTED', 'DISCARDED'].includes(o.status)) throw conflict(`Organ already ${o.status.toLowerCase()}`);
  const a = await requestApproval(req, { actionType: 'ORGAN_DISCARD', entityType: 'case_organ', entityId: o.id, orgScope: o.donor_hospital_id, payload: { reason }, summary: `Discard ${o.organ} from ${o.case_no}: ${reason}` });
  res.status(202).json(a);
});

/** Manual allocation outside rank order (e.g. medical emergency) — SOTTO only, two-person rule. */
allocationRouter.post('/organs/:id/override', requirePerm('allocation.override'), async (req, res) => {
  const o = await organAccess(req, String(req.params.id));
  const b = parse(z.object({ recipientId: z.string().uuid(), reason: z.string().min(20).max(1000) }), req.body);
  if (!['ALLOCATING', 'AVAILABLE', 'ESCALATED'].includes(o.status)) throw conflict('Organ is not available for allocation');
  const r = await db.one<any>('SELECT registry_id, organ, status FROM recipients WHERE id = $1', [b.recipientId]);
  if (!r || r.organ !== o.organ || r.status !== 'ACTIVE') throw badRequest('Recipient is not an active candidate for this organ');
  const a = await requestApproval(req, { actionType: 'ALLOCATION_OVERRIDE', entityType: 'case_organ', entityId: o.id, orgScope: null, payload: b, summary: `Override: allocate ${o.organ} (${o.case_no}) to ${r.registry_id}. Reason: ${b.reason}` });
  res.status(202).json(a);
});

// ---------------- Offers ----------------
offerRouter.get('/', requirePerm('offer.respond', 'crossmatch.record', 'allocation.run'), async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : null;
  const rows = await db.query(
    `SELECT f.id, f.status, f.rank, f.wave, f.sent_at, f.expires_at, f.responded_at, f.decline_code, f.crossmatch,
            co.organ, co.laterality, co.id AS case_organ_id, dc.case_no, dc.id AS case_id, dc.age AS donor_age, dc.sex AS donor_sex, dc.blood_group AS donor_blood_group,
            dh.name AS donor_hospital, r.registry_id, r.name AS recipient_name, r.blood_group AS recipient_blood_group, h.name AS hospital_name
       FROM offers f JOIN case_organs co ON co.id = f.case_organ_id JOIN donor_cases dc ON dc.id = co.case_id
       JOIN organizations dh ON dh.id = dc.hospital_id JOIN recipients r ON r.id = f.recipient_id JOIN organizations h ON h.id = f.hospital_id
      WHERE ($1::boolean OR f.hospital_id = $2) AND ($3::text IS NULL OR f.status = $3)
      ORDER BY f.status = 'PENDING' DESC, f.sent_at DESC LIMIT 200`,
    [isStateWide(req), req.user!.orgId, status],
  );
  res.json(rows);
});

offerRouter.get('/decline-codes', (_req, res) => res.json(DECLINE_CODES));

offerRouter.get('/:id', async (req, res) => {
  const f = await db.one<any>(
    `SELECT f.*, co.organ, co.laterality, co.quality, co.non_util_risk, co.status AS organ_status, co.case_id,
            dc.case_no, dc.age, dc.sex, dc.blood_group, dc.height_cm, dc.weight_kg, dc.cause_of_death, dc.hla AS donor_hla, dc.virology, dc.labs, dc.comorbidities, dc.cross_clamp_at,
            dh.name AS donor_hospital, dh.city AS donor_city, dh.lat AS dlat, dh.lng AS dlng,
            r.registry_id, r.name AS recipient_name, r.blood_group AS recipient_blood_group, r.hla AS recipient_hla, r.cpra, r.dob AS recipient_dob, r.weight_kg AS recipient_weight, r.sex AS recipient_sex, r.urgency AS recipient_urgency, r.dialysis_start AS recipient_dialysis_start, r.clinical AS recipient_clinical,
            h.name AS hospital_name, h.lat AS hlat, h.lng AS hlng, ar.ranked
       FROM offers f JOIN case_organs co ON co.id = f.case_organ_id JOIN donor_cases dc ON dc.id = co.case_id
       JOIN organizations dh ON dh.id = dc.hospital_id JOIN recipients r ON r.id = f.recipient_id JOIN organizations h ON h.id = f.hospital_id
       JOIN allocation_runs ar ON ar.id = f.run_id
      WHERE f.id = $1`,
    [req.params.id],
  );
  if (!f) throw notFound('Offer');
  if (!isStateWide(req) && f.hospital_id !== req.user!.orgId) throw forbidden('This offer belongs to another hospital');
  const entry = (f.ranked as any[]).find((r) => r.recipientId === f.recipient_id) ?? null;
  delete f.ranked;
  const policy = await getActivePolicy();
  const max = policy.config.organs[f.organ]?.maxCitHours;
  const insights = buildInsights({
    organ: f.organ,
    donor: { age: f.age, sex: f.sex, bloodGroup: f.blood_group, hla: f.donor_hla, weightKg: f.weight_kg, creatinine: f.labs?.creatinine, diabetes: f.comorbidities?.diabetes, hypertension: f.comorbidities?.hypertension, causeOfDeath: f.cause_of_death, hcvPositive: (f.virology?.hcv ?? '').startsWith('POS') },
    recipient: { age: ageYears(f.recipient_dob), sex: f.recipient_sex, bloodGroup: f.recipient_blood_group, hla: f.recipient_hla, cpra: f.cpra, weightKg: f.recipient_weight, dialysisYears: f.recipient_dialysis_start ? +yearsSince(f.recipient_dialysis_start).toFixed(1) : 0, diabetes: f.recipient_clinical?.diabetes, meld: f.recipient_urgency?.meld, prevTransplants: f.recipient_clinical?.prevTransplants, urgencyStatus: f.recipient_urgency?.status },
    citHours: entry?.expectedCitHours ?? 0,
    ai: entry?.ai ?? null,
    compatible: true,
    nonUtilRisk: f.non_util_risk,
  });
  res.json({
    ...f,
    recipient_age: ageYears(f.recipient_dob),
    rankingEntry: entry,
    insights,
    route: estimate({ lat: f.dlat, lng: f.dlng }, { lat: f.hlat, lng: f.hlng }),
    viability: { maxHours: max, hoursLeft: f.cross_clamp_at ? +(max - hoursSince(f.cross_clamp_at)).toFixed(2) : null },
    featureLabels: FEATURE_LABELS,
  });
});

offerRouter.post('/:id/respond', requirePerm('offer.respond'), async (req, res) => {
  const b = parse(z.object({ accept: z.boolean(), code: z.enum(Object.keys(DECLINE_CODES) as [keyof typeof DECLINE_CODES]).optional(), note: z.string().max(500).optional() }), req.body);
  res.json(await respondToOffer(String(req.params.id), { ...actorOf(req), roles: req.user!.roles }, b));
});

offerRouter.post('/:id/crossmatch', requirePerm('crossmatch.record'), async (req, res) => {
  const b = parse(z.object({ result: z.enum(['NEGATIVE', 'POSITIVE']), method: z.enum(['CDC', 'FLOW', 'VIRTUAL']), note: z.string().max(500).optional() }), req.body);
  res.json(await recordCrossmatch(String(req.params.id), actorOf(req), b));
});

// ---------------- AI compatibility checker ----------------
const hla = z.object({ A: z.array(z.string()).max(2).default([]), B: z.array(z.string()).max(2).default([]), DR: z.array(z.string()).max(2).default([]) });
export const manualSchema = z.object({
  organ: z.enum(ORGANS),
  citHours: z.number().min(0).max(400).default(6),
  donor: z.object({
    age: z.number().int().min(0).max(100),
    sex: z.enum(['M', 'F', 'O']),
    bloodGroup: z.enum(BLOOD_GROUPS),
    weightKg: z.number().optional(),
    heightCm: z.number().optional(),
    hla: hla.prefault({}),
    creatinine: z.number().optional(),
    diabetes: z.boolean().default(false),
    hypertension: z.boolean().default(false),
    causeOfDeath: z.string().optional(),
    hcvPositive: z.boolean().default(false),
  }),
  recipient: z.object({
    age: z.number().int().min(0).max(100),
    sex: z.enum(['M', 'F', 'O']),
    bloodGroup: z.enum(BLOOD_GROUPS),
    weightKg: z.number().optional(),
    hla: hla.prefault({}),
    unacceptableAntigens: z.array(z.string()).default([]),
    cpra: z.number().min(0).max(100).default(0),
    dialysisYears: z.number().min(0).default(0),
    diabetes: z.boolean().default(false),
    meld: z.number().optional(),
    prevTransplants: z.number().int().min(0).default(0),
  }),
});

export function ruleChecks(organ: string, d: any, r: any, unacceptable: string[]) {
  const checks = [];
  const abo = aboCompatible(d.bloodGroup, r.bloodGroup);
  checks.push({ rule: 'ABO compatibility', pass: abo, detail: `Donor ${d.bloodGroup} → recipient ${r.bloodGroup}` });
  if (organ !== 'CORNEA') {
    const xm = virtualCrossmatch(d.hla ?? {}, unacceptable);
    checks.push({ rule: 'Virtual crossmatch', pass: !xm.positive, detail: xm.positive ? `Unacceptable antigens present: ${xm.conflicts.join(', ')}` : 'No donor-specific antibodies against listed antigens' });
    const mm = hlaMismatches(d.hla ?? {}, r.hla ?? {});
    checks.push({ rule: 'HLA mismatch (A-B-DR)', pass: true, info: true, detail: `${mm.A}-${mm.B}-${mm.DR} (${mm.total}/6)${mm.typed ? '' : ' — incomplete typing'}` });
  }
  const ratio = d.weightKg && r.weightKg ? d.weightKg / r.weightKg : null;
  const sr = DEFAULT_POLICY.organs[organ]?.sizeRatio;
  if (sr && ratio) checks.push({ rule: 'Size match', pass: ratio >= sr.min && ratio <= sr.max, detail: `Weight ratio ${ratio.toFixed(2)} (allowed ${sr.min}–${sr.max})` });
  if (d.hcvPositive) checks.push({ rule: 'HCV-positive donor', pass: false, warn: true, detail: 'Only for recipients who have consented to HCV-positive organs' });
  return checks;
}

compatRouter.post('/check', requirePerm('ai.use'), async (req, res) => {
  const b = parse(manualSchema, req.body);
  const checks = ruleChecks(b.organ, b.donor, b.recipient, b.recipient.unacceptableAntigens);
  const hardFail = checks.some((c) => !c.pass && !c.warn && !c.info);
  const ai = predictGraft(b.organ, b.donor, b.recipient, b.citHours);
  await audit(actorOf(req), 'ai.compat_check', null, null, { organ: b.organ, hardFail, probability: ai?.probability ?? null });
  const insights = buildInsights({ organ: b.organ, donor: b.donor, recipient: b.recipient, citHours: b.citHours, ai, compatible: !hardFail });
  res.json({ compatible: !hardFail, checks, ai, insights, featureLabels: FEATURE_LABELS, model: models.graft ? { metrics: models.graft.file.metrics, data: models.graft.file.data } : null });
});

/** Check a real donor organ against a real waiting-list patient (both must be accessible to the user). */
compatRouter.post('/check-pair', requirePerm('ai.use'), async (req, res) => {
  const b = parse(z.object({ caseOrganId: z.string().uuid(), recipientId: z.string().uuid() }), req.body);
  const { row, ctx } = await buildContext(b.caseOrganId);
  await assertOrgAccess(req, row.donor_hospital_id, 'donor_case', row.case_id);
  const r = await db.one<any>('SELECT * FROM recipients WHERE id = $1', [b.recipientId]);
  if (!r) throw notFound('Recipient');
  if (r.organ !== row.organ) throw badRequest(`Recipient is listed for ${r.organ.toLowerCase()}, not ${row.organ.toLowerCase()}`);
  const recipientHosp = await db.one<any>('SELECT lat, lng, name FROM organizations WHERE id = $1', [r.hospital_id]);
  const route = estimate(ctx.donorHospital, recipientHosp);
  const cit = ctx.hoursSinceClamp + (ctx.hoursSinceClamp ? 0 : 2) + route.best.etaMinutes / 60;
  const rf = { age: ageYears(r.dob), sex: r.sex, bloodGroup: r.blood_group, hla: r.hla, cpra: r.cpra, weightKg: r.weight_kg, dialysisYears: r.dialysis_start ? yearsSince(r.dialysis_start) : 0, diabetes: r.clinical?.diabetes, meld: r.urgency?.meld, prevTransplants: r.clinical?.prevTransplants };
  const checks = ruleChecks(row.organ, ctx.donor, rf, r.unacceptable_antigens ?? []);
  const ai = predictGraft(row.organ, ctx.donor, rf, cit);
  await audit(actorOf(req), 'ai.compat_check_pair', 'case_organ', b.caseOrganId, { recipient: r.registry_id, probability: ai?.probability ?? null });
  const compatible = !checks.some((c) => !c.pass && !c.warn && !c.info);
  const insights = buildInsights({ organ: row.organ, donor: ctx.donor, recipient: { ...rf, urgencyStatus: r.urgency?.status }, citHours: cit, ai, compatible, nonUtilRisk: row.non_util_risk });
  res.json({ compatible, checks, ai, insights, route, expectedCitHours: +cit.toFixed(1), recipient: { registryId: r.registry_id, hospital: recipientHosp.name }, featureLabels: FEATURE_LABELS });
});

compatRouter.get('/organ-risk/:caseOrganId', requirePerm('ai.use'), async (req, res) => {
  const { row, ctx } = await buildContext(String(req.params.caseOrganId));
  await assertOrgAccess(req, row.donor_hospital_id, 'donor_case', row.case_id);
  const declines = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM offers WHERE case_organ_id = $1 AND status IN ('DECLINED','EXPIRED','CROSSMATCH_POSITIVE')`, [row.id]);
  const cands = (await loadCandidates(row.organ)).length;
  res.json({ risk: predictNonUtilization(ctx.organ, ctx.donor, { declines: declines?.n ?? 0, hoursElapsed: ctx.hoursSinceClamp, candidates: cands }), featureLabels: FEATURE_LABELS });
});

compatRouter.get('/model-card', (_req, res) => {
  const card = (m: typeof models.graft) =>
    m && { name: m.file.name, target: m.file.target, framework: m.file.framework, features: m.file.features.map((f) => ({ key: f, label: FEATURE_LABELS[f] ?? f })), metrics: m.file.metrics, importance: m.file.importance.slice(0, 12), data: m.file.data, monotone: m.file.monotone_constraints, trees: m.file.trees.length };
  res.json({ graftSurvival: card(models.graft), nonUtilization: card(models.util) });
});

// ---------------- Allocation policy (versioned; activation needs a second officer) ----------------
policyRouter.get('/active', async (_req, res) => {
  res.json(await getActivePolicy());
});

policyRouter.get('/versions', requirePerm('policy.manage'), async (_req, res) => {
  res.json(await db.query('SELECT p.id, p.version, p.notes, p.active, p.created_at, p.activated_at, u.name AS created_by_name, a.name AS approved_by_name FROM policies p LEFT JOIN users u ON u.id = p.created_by LEFT JOIN users a ON a.id = p.approved_by ORDER BY version DESC'));
});

policyRouter.post('/', requirePerm('policy.manage'), async (req, res) => {
  const b = parse(z.object({ config: policySchema, notes: z.string().min(5).max(1000) }), req.body);
  const v = (await db.one<{ v: number }>('SELECT coalesce(max(version),0)::int + 1 AS v FROM policies'))!.v;
  const p = await db.one<any>('INSERT INTO policies(version, config, notes, created_by) VALUES ($1,$2,$3,$4) RETURNING id, version', [v, JSON.stringify(b.config), b.notes, req.user!.id]);
  await audit(actorOf(req), 'policy.drafted', 'policy', p.id, { version: v, notes: b.notes });
  const a = await requestApproval(req, { actionType: 'POLICY_ACTIVATE', entityType: 'policy', entityId: p.id, orgScope: null, payload: { version: v }, summary: `Activate allocation policy v${v}: ${b.notes}` });
  res.status(201).json({ policy: p, approval: a });
});
