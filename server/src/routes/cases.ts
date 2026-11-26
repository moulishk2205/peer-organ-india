import { Router, type Request } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.js';
import { nextCode } from '../lib/ids.js';
import { actorOf, assertOrgAccess, hasPerm, isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { audit } from '../audit/audit.js';
import { BLOOD_GROUPS, ORGANS, requiredDeceasedDocs, MAX_CIT_HOURS, DOC_TYPES } from '../domain/medical.js';
import { hoursSince } from '../domain/logistics.js';
import { broadcastChange, notifyOrgRoles, notifyState, usersWithRoles } from '../notify/notify.js';
import { carePreferencesSchema } from './citizen.js';
import { getActivePolicy } from '../allocation/service.js';

export const caseRouter = Router();
caseRouter.use(requireStaff);

const hlaSchema = z.object({ A: z.array(z.string().max(10)).max(2).optional(), B: z.array(z.string().max(10)).max(2).optional(), DR: z.array(z.string().max(10)).max(2).optional() });
const virologySchema = z.object({ hiv: z.enum(['NEG', 'POS']).optional(), hbsag: z.enum(['NEG', 'POS']).optional(), hcv: z.enum(['NEG', 'POS']).optional(), hbcab: z.enum(['NEG', 'POS']).optional() });

async function loadCase(id: string) {
  const c = await db.one<any>('SELECT dc.*, o.name AS hospital_name, o.district AS hospital_district, o.lat, o.lng FROM donor_cases dc JOIN organizations o ON o.id = dc.hospital_id WHERE dc.id = $1', [id]);
  if (!c) throw notFound('Donor case');
  return c;
}

/** Hospitals that received an offer for this case's organs get a limited, de-identified view. */
async function partnerOrgs(caseId: string): Promise<string[]> {
  const rows = await db.query<{ hospital_id: string }>(`SELECT DISTINCT o.hospital_id FROM offers o JOIN case_organs co ON co.id = o.case_organ_id WHERE co.case_id = $1`, [caseId]);
  return rows.map((r) => r.hospital_id);
}

async function access(req: Request, c: any) {
  const partners = await partnerOrgs(c.id);
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id, partners);
  const full = isStateWide(req) || req.user!.orgId === c.hospital_id || !!(await db.one('SELECT 1 FROM break_glass WHERE user_id = $1 AND entity_id = $2 AND expires_at > now()', [req.user!.id, c.id]));
  return { full, partners };
}

async function caseAudience(c: any) {
  const ids = await usersWithRoles(c.hospital_id, ['ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'LOGISTICS', 'HOSPITAL_ADMIN']);
  for (const p of await partnerOrgs(c.id)) ids.push(...(await usersWithRoles(p, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'LOGISTICS'])));
  ids.push(...(await usersWithRoles(null, ['SOTTO_OFFICER'])));
  return ids;
}
const touch = async (c: any) => broadcastChange(await caseAudience(c), 'case', c.id);

caseRouter.get('/', requirePerm('donor.read'), async (req, res) => {
  const scope = isStateWide(req);
  const rows = await db.query(
    `SELECT dc.id, dc.case_no, dc.stage, dc.age, dc.sex, dc.blood_group, dc.cause_of_death, dc.created_at, dc.cross_clamp_at, dc.hospital_id, o.name AS hospital_name,
            (SELECT json_agg(json_build_object('organ', co.organ, 'status', co.status)) FROM case_organs co WHERE co.case_id = dc.id) AS organs
       FROM donor_cases dc JOIN organizations o ON o.id = dc.hospital_id
      WHERE ($1::boolean OR dc.hospital_id = $2 OR dc.id IN (SELECT co.case_id FROM case_organs co JOIN offers f ON f.case_organ_id = co.id WHERE f.hospital_id = $2))
      ORDER BY dc.stage IN ('CLOSED','NOT_PROCEEDING'), dc.created_at DESC LIMIT 300`,
    [scope, req.user!.orgId],
  );
  res.json(rows);
});

/** Step 1 — ICU raises an alert for a potential donor (GCS 3, ventilated, non-reversible cause). */
caseRouter.post('/', requirePerm('donor.create'), async (req, res) => {
  const b = parse(
    z.object({
      patientRef: z.string().min(1).max(60),
      donorName: z.string().max(120).optional(),
      age: z.number().int().min(0).max(100),
      sex: z.enum(['M', 'F', 'O']),
      causeOfDeath: z.string().min(2).max(200),
      gcs: z.number().int().min(3).max(15),
      isMlc: z.boolean().default(false),
      bloodGroup: z.enum(BLOOD_GROUPS).optional(),
      heightCm: z.number().min(30).max(230).optional(),
      weightKg: z.number().min(2).max(250).optional(),
    }),
    req.body,
  );
  const c = await db.one<any>(
    `INSERT INTO donor_cases(case_no, hospital_id, patient_ref, donor_name, age, sex, cause_of_death, gcs, is_mlc, police_clearance, blood_group, height_cm, weight_kg, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [await nextCode('DC'), req.user!.orgId, b.patientRef, b.donorName ?? null, b.age, b.sex, b.causeOfDeath, b.gcs, b.isMlc, b.isMlc ? 'PENDING' : 'NOT_REQUIRED', b.bloodGroup ?? null, b.heightCm ?? null, b.weightKg ?? null, req.user!.id],
  );
  await audit(actorOf(req), 'case.alert', 'donor_case', c.id, { caseNo: c.case_no, gcs: b.gcs, mlc: b.isMlc });
  await notifyOrgRoles(req.user!.orgId!, ['TRANSPLANT_COORDINATOR', 'BRAIN_DEATH_BOARD'], { type: 'case', severity: 'warning', title: `Potential donor alert ${c.case_no}`, body: `${b.age}y ${b.sex}, GCS ${b.gcs}. Begin brain-stem death evaluation.`, link: `/staff/cases/${c.id}` });
  await notifyState({ type: 'case', title: `Potential donor reported: ${c.case_no}`, link: `/staff/cases/${c.id}` });
  res.status(201).json(c);
});

async function checklist(c: any) {
  const tests = await db.query<any>('SELECT test_no, result, performed_at FROM brain_death_tests WHERE case_id = $1 ORDER BY test_no', [c.id]);
  const docs = await db.query<any>(`SELECT doc_type, status FROM documents WHERE entity_type = 'donor_case' AND entity_id = $1`, [c.id]);
  const organs = await db.query<any>('SELECT id FROM case_organs WHERE case_id = $1', [c.id]);
  const verified = new Set(docs.filter((d) => d.status === 'VERIFIED').map((d) => d.doc_type));
  const v = c.virology ?? {};
  const items = [
    { key: 'bd1', label: 'Brain-stem death test 1 confirmed', ok: tests.some((t) => t.test_no === 1 && t.result === 'CONFIRMED') },
    { key: 'bd2', label: 'Brain-stem death test 2 confirmed (≥ 6 h after test 1)', ok: tests.some((t) => t.test_no === 2 && t.result === 'CONFIRMED') },
    { key: 'consent', label: 'Family consent granted (Form 8)', ok: c.family?.decision === 'GRANTED' },
    { key: 'police', label: 'Police clearance (MLC)', ok: !c.is_mlc || c.police_clearance === 'GRANTED' },
    { key: 'blood', label: 'Blood group confirmed', ok: !!c.blood_group },
    { key: 'hla', label: 'HLA typing (A, B, DR)', ok: !!(c.hla?.A?.length && c.hla?.B?.length && c.hla?.DR?.length) },
    { key: 'virology', label: 'Virology (HIV, HBsAg, HCV)', ok: !!(v.hiv && v.hbsag && v.hcv) },
    { key: 'organs', label: 'Organs assessed and listed', ok: organs.length > 0 },
    ...requiredDeceasedDocs(c.is_mlc).map((d) => ({ key: `doc:${d}`, label: `${DOC_TYPES[d]} — verified`, ok: verified.has(d) })),
  ];
  return { items, ready: items.every((i) => i.ok) };
}

caseRouter.get('/:id', requirePerm('donor.read'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  const { full } = await access(req, c);
  const policy = await getActivePolicy();
  const organs = await db.query<any>(
    `SELECT co.*, r.registry_id AS recipient_registry_id, h.name AS recipient_hospital_name,
            (SELECT row_to_json(t) FROM transports t WHERE t.case_organ_id = co.id ORDER BY t.created_at DESC LIMIT 1) AS transport,
            (SELECT row_to_json(p) FROM packages p WHERE p.case_organ_id = co.id) AS package
       FROM case_organs co LEFT JOIN recipients r ON r.id = co.recipient_id LEFT JOIN organizations h ON h.id = co.hospital_id
      WHERE co.case_id = $1 ORDER BY co.created_at`,
    [c.id],
  );
  const hoursClamp = hoursSince(c.cross_clamp_at);
  for (const o of organs) {
    const max = policy.config.organs[o.organ]?.maxCitHours ?? MAX_CIT_HOURS[o.organ as keyof typeof MAX_CIT_HOURS];
    o.viability = { maxHours: max, hoursLeft: c.cross_clamp_at ? +(max - hoursClamp).toFixed(2) : null, deadline: c.cross_clamp_at ? new Date(new Date(c.cross_clamp_at).getTime() + max * 3600_000).toISOString() : null };
    o.offers = await db.query(
      `SELECT f.id, f.rank, f.wave, f.status, f.sent_at, f.expires_at, f.responded_at, f.decline_code, f.crossmatch, f.hospital_id, h.name AS hospital_name, r.registry_id
         FROM offers f JOIN organizations h ON h.id = f.hospital_id JOIN recipients r ON r.id = f.recipient_id WHERE f.case_organ_id = $1 ORDER BY f.sent_at`,
      [o.id],
    );
    const run = await db.one<any>('SELECT id, policy_version, fast_track, created_at, ranked, excluded FROM allocation_runs WHERE case_organ_id = $1 ORDER BY created_at DESC LIMIT 1', [o.id]);
    o.run = run ? { ...run, ranked: (run.ranked as any[]).slice(0, 25), rankedCount: run.ranked.length, excludedCount: run.excluded.length } : null;
  }
  const tests = await db.query<any>(
    `SELECT t.*, (SELECT json_agg(u.name) FROM users u WHERE u.id = ANY(t.board)) AS board_names FROM brain_death_tests t WHERE t.case_id = $1 ORDER BY test_no`,
    [c.id],
  );
  const result: any = { ...c, organs, tests, checklist: await checklist(c), full };
  if (!full) {
    // Partner hospitals see clinical data needed to decide on an offer, never identity or family details.
    for (const k of ['donor_name', 'patient_ref', 'family', 'care_preferences', 'pledge_id']) delete result[k];
    result.tests = tests.map((t) => ({ test_no: t.test_no, result: t.result, performed_at: t.performed_at }));
    result.organs = organs.filter((o) => o.offers.some((f: any) => f.hospital_id === req.user!.orgId) || o.hospital_id === req.user!.orgId).map((o) => ({ ...o, run: null, offers: o.offers.filter((f: any) => f.hospital_id === req.user!.orgId) }));
  }
  res.json(result);
});

caseRouter.patch('/:id', requirePerm('donor.write', 'lab.record'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (['CLOSED', 'NOT_PROCEEDING'].includes(c.stage)) throw conflict('Case is closed');
  const b = parse(
    z.object({
      bloodGroup: z.enum(BLOOD_GROUPS).optional(),
      heightCm: z.number().min(30).max(230).optional(),
      weightKg: z.number().min(2).max(250).optional(),
      hla: hlaSchema.optional(),
      virology: virologySchema.optional(),
      labs: z.record(z.string(), z.number()).optional(),
      comorbidities: z.object({ diabetes: z.boolean().optional(), hypertension: z.boolean().optional(), smoker: z.boolean().optional(), alcohol: z.boolean().optional(), malignancy: z.boolean().optional() }).optional(),
      policeClearance: z.enum(['PENDING', 'GRANTED', 'DENIED']).optional(),
      carePreferences: carePreferencesSchema.optional(),
    }),
    req.body,
  );
  if (c.stage === 'ALLOCATION' && (b.bloodGroup || b.hla || b.virology)) throw conflict('Blood group, HLA and virology are locked once allocation has started. Contact the SOTTO to re-open.');
  if (b.policeClearance && !c.is_mlc) throw badRequest('Not a medico-legal case');
  await db.query(
    `UPDATE donor_cases SET blood_group = coalesce($2, blood_group), height_cm = coalesce($3, height_cm), weight_kg = coalesce($4, weight_kg),
            hla = coalesce($5::jsonb, hla), virology = virology || coalesce($6::jsonb, '{}'::jsonb), labs = labs || coalesce($7::jsonb, '{}'::jsonb),
            comorbidities = comorbidities || coalesce($8::jsonb, '{}'::jsonb), police_clearance = coalesce($9, police_clearance),
            care_preferences = coalesce($10::jsonb, care_preferences), updated_at = now() WHERE id = $1`,
    [c.id, b.bloodGroup ?? null, b.heightCm ?? null, b.weightKg ?? null, b.hla ? JSON.stringify(b.hla) : null, b.virology ? JSON.stringify(b.virology) : null, b.labs ? JSON.stringify(b.labs) : null, b.comorbidities ? JSON.stringify(b.comorbidities) : null, b.policeClearance ?? null, b.carePreferences ? JSON.stringify(b.carePreferences) : null],
  );
  await audit(actorOf(req), 'case.updated', 'donor_case', c.id, { fields: Object.keys(b) });
  await touch(c);
  res.json({ ok: true });
});

caseRouter.post('/:id/begin-testing', requirePerm('donor.write'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (c.stage !== 'ALERT') throw conflict('Testing already started');
  await db.query(`UPDATE donor_cases SET stage = 'BRAIN_DEATH_TESTING', updated_at = now() WHERE id = $1`, [c.id]);
  await audit(actorOf(req), 'case.stage', 'donor_case', c.id, { to: 'BRAIN_DEATH_TESTING' });
  await touch(c);
  res.json({ ok: true });
});

/**
 * Brain-stem death certification (Form 10). The Board of Medical Experts has four members:
 * the RMP in charge of the hospital, an RMP nominated from the approved panel, a neurologist /
 * neurosurgeon (or other nominated specialist), and the treating doctor. None may be part of
 * the transplant team. Two sets of tests, at least six hours apart, are required.
 */
caseRouter.post('/:id/brain-death-tests', requirePerm('braindeath.record'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (!['BRAIN_DEATH_TESTING'].includes(c.stage)) throw conflict('Case is not in the brain-stem death testing stage');
  const b = parse(
    z.object({
      testNo: z.union([z.literal(1), z.literal(2)]),
      performedAt: z.string().datetime({ offset: true }),
      board: z.object({ inCharge: z.string().uuid(), nominated: z.string().uuid(), neuro: z.string().uuid(), treating: z.string().uuid() }),
      findings: z.object({
        pupilsFixed: z.boolean(),
        cornealReflexAbsent: z.boolean(),
        oculocephalicAbsent: z.boolean(),
        vestibuloOcularAbsent: z.boolean(),
        gagCoughAbsent: z.boolean(),
        motorResponseAbsent: z.boolean(),
        apnoeaTestPositive: z.boolean(),
        paco2AtEnd: z.number().min(0).max(150).optional(),
        preconditionsMet: z.boolean(),
        notes: z.string().max(1000).optional(),
      }),
    }),
    req.body,
  );
  const ids = Object.values(b.board);
  if (new Set(ids).size !== 4) throw badRequest('The Board must have four different members');
  if (!ids.includes(req.user!.id)) throw forbidden('Only a member of the Board can record the test');
  const members = await db.query<any>(`SELECT id, roles, hpr_verified, org_id, status FROM users WHERE id = ANY($1)`, [ids]);
  if (members.length !== 4 || members.some((m) => m.status !== 'ACTIVE')) throw badRequest('All Board members must be active staff');
  if (members.some((m) => m.roles.includes('TRANSPLANT_SURGEON'))) throw badRequest('Members of the transplant team cannot serve on the brain-stem death Board');
  if (members.some((m) => !m.hpr_verified)) throw badRequest('All Board members must have a verified HPR registration');
  if (new Date(b.performedAt) > new Date(Date.now() + 5 * 60_000)) throw badRequest('Test time cannot be in the future');
  if (b.testNo === 2) {
    const t1 = await db.one<any>('SELECT performed_at, result FROM brain_death_tests WHERE case_id = $1 AND test_no = 1', [c.id]);
    if (!t1) throw badRequest('Record test 1 first');
    if (t1.result !== 'CONFIRMED') throw badRequest('Test 1 did not confirm brain-stem death');
    if ((new Date(b.performedAt).getTime() - new Date(t1.performed_at).getTime()) / 3_600_000 < 6) throw badRequest('Test 2 must be at least 6 hours after test 1');
  }
  const f = b.findings;
  const confirmed = f.preconditionsMet && f.pupilsFixed && f.cornealReflexAbsent && f.oculocephalicAbsent && f.vestibuloOcularAbsent && f.gagCoughAbsent && f.motorResponseAbsent && f.apnoeaTestPositive;
  const result = confirmed ? 'CONFIRMED' : 'NOT_CONFIRMED';
  await db.tx(async () => {
    await db.query(`INSERT INTO brain_death_tests(case_id, test_no, performed_at, board, findings, result, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
      c.id, b.testNo, b.performedAt, [b.board.inCharge, b.board.nominated, b.board.neuro, b.board.treating], JSON.stringify({ ...f, positions: b.board }), result, req.user!.id,
    ]);
    if (b.testNo === 2 && confirmed) await db.query(`UPDATE donor_cases SET stage = 'FAMILY_CONSENT', updated_at = now() WHERE id = $1`, [c.id]);
    if (!confirmed) await db.query(`UPDATE donor_cases SET stage_reason = 'Brain-stem death not confirmed on test ' || $2, updated_at = now() WHERE id = $1`, [c.id, String(b.testNo)]);
  });
  await audit(actorOf(req), 'case.brain_death_test', 'donor_case', c.id, { testNo: b.testNo, result, board: ids });
  if (b.testNo === 2 && confirmed) {
    await notifyOrgRoles(c.hospital_id, ['TRANSPLANT_COORDINATOR'], { type: 'case', severity: 'warning', title: `${c.case_no}: brain-stem death certified — begin family counselling`, link: `/staff/cases/${c.id}` });
  }
  await touch(c);
  res.status(201).json({ result });
});

caseRouter.get('/:id/pledge-check', requirePerm('consent.record'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  const q = parse(z.object({ pledgeNo: z.string().optional(), phone: z.string().optional() }), req.query);
  if (!q.pledgeNo && !q.phone) throw badRequest('Provide pledge number or registered mobile number');
  const p = await db.one<any>(
    `SELECT p.id, p.pledge_no, p.organs, p.tissues, p.status, p.nominees, p.care_preferences, u.name FROM pledges p JOIN users u ON u.id = p.user_id
      WHERE p.status = 'ACTIVE' AND (p.pledge_no = $1 OR u.phone = $2) LIMIT 1`,
    [q.pledgeNo ?? null, q.phone ?? null],
  );
  await audit(actorOf(req), 'case.pledge_lookup', 'donor_case', c.id, { found: !!p });
  res.json(p ?? { found: false });
});

caseRouter.post('/:id/consent', requirePerm('consent.record'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (c.stage !== 'FAMILY_CONSENT') throw conflict('Consent can be recorded only after brain-stem death is certified');
  const b = parse(
    z.object({
      decision: z.enum(['GRANTED', 'REFUSED']),
      consenterName: z.string().min(2).max(120),
      consenterPhone: z.string().regex(/^[6-9]\d{9}$/).optional(),
      relationship: z.string().min(2).max(60),
      organsConsented: z.array(z.enum(ORGANS)).default([]),
      tissuesConsented: z.array(z.string()).default([]),
      counsellorName: z.string().min(2).max(120),
      pledgeId: z.string().uuid().optional(),
      refusalReason: z.string().max(300).optional(),
      carePreferences: carePreferencesSchema.prefault({}),
    }),
    req.body,
  );
  if (b.decision === 'GRANTED' && b.organsConsented.length + b.tissuesConsented.length === 0) throw badRequest('List the organs / tissues the family consented to');
  const family = { decision: b.decision, consenterName: b.consenterName, consenterPhone: b.consenterPhone ?? null, relationship: b.relationship, organsConsented: b.organsConsented, tissuesConsented: b.tissuesConsented, counsellorName: b.counsellorName, refusalReason: b.refusalReason ?? null, recordedAt: new Date().toISOString(), recordedBy: req.user!.id };
  await db.query(`UPDATE donor_cases SET family = $2, pledge_id = $3, care_preferences = $4, stage = $5, stage_reason = $6, updated_at = now() WHERE id = $1`, [
    c.id, JSON.stringify(family), b.pledgeId ?? null, JSON.stringify(b.carePreferences), b.decision === 'GRANTED' ? 'WORKUP' : 'NOT_PROCEEDING', b.decision === 'REFUSED' ? 'Family declined donation' : null,
  ]);
  await audit(actorOf(req), 'case.consent', 'donor_case', c.id, { decision: b.decision, organs: b.organsConsented, linkedPledge: !!b.pledgeId });
  await touch(c);
  res.json({ ok: true });
});

caseRouter.post('/:id/organs', requirePerm('donor.write'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (!['WORKUP', 'ALLOCATION'].includes(c.stage)) throw conflict('Organs are listed during donor work-up');
  const b = parse(
    z.object({ organs: z.array(z.object({ organ: z.enum(ORGANS), laterality: z.enum(['LEFT', 'RIGHT', 'EN_BLOC', 'SPLIT_LEFT', 'SPLIT_RIGHT']).optional(), quality: z.record(z.string(), z.any()).prefault({}) })).min(1) }),
    req.body,
  );
  const consented = new Set<string>([...(c.family?.organsConsented ?? []), ...(c.family?.tissuesConsented ?? [])]);
  for (const o of b.organs) if (!consented.has(o.organ)) throw badRequest(`Family did not consent to ${o.organ.toLowerCase()} donation`);
  const created = [];
  for (const o of b.organs) {
    created.push(await db.one('INSERT INTO case_organs(case_id, organ, laterality, quality) VALUES ($1,$2,$3,$4) RETURNING *', [c.id, o.organ, o.laterality ?? null, JSON.stringify(o.quality)]));
  }
  await audit(actorOf(req), 'case.organs_listed', 'donor_case', c.id, { organs: b.organs.map((o) => o.organ + (o.laterality ? `:${o.laterality}` : '')) });
  await touch(c);
  res.status(201).json(created);
});

caseRouter.get('/:id/checklist', requirePerm('donor.read'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await access(req, c);
  res.json(await checklist(c));
});

caseRouter.post('/:id/ready', requirePerm('donor.write'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (c.stage !== 'WORKUP') throw conflict('Case must be in work-up');
  const cl = await checklist(c);
  if (!cl.ready) throw badRequest('Pre-allocation checklist incomplete', cl.items.filter((i) => !i.ok).map((i) => i.label));
  await db.query(`UPDATE donor_cases SET stage = 'ALLOCATION', updated_at = now() WHERE id = $1`, [c.id]);
  await audit(actorOf(req), 'case.stage', 'donor_case', c.id, { to: 'ALLOCATION' });
  await notifyState({ type: 'case', severity: 'warning', title: `${c.case_no} ready for allocation`, link: `/staff/cases/${c.id}` });
  await touch(c);
  res.json({ ok: true });
});

caseRouter.post('/:id/cross-clamp', requirePerm('donor.write'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  if (c.stage !== 'ALLOCATION' && c.stage !== 'RETRIEVAL') throw conflict('Retrieval starts after allocation');
  if (c.cross_clamp_at) throw conflict('Cross-clamp time already recorded');
  const { at } = parse(z.object({ at: z.string().datetime({ offset: true }).optional() }), req.body);
  const when = at ? new Date(at) : new Date();
  if (when.getTime() > Date.now() + 5 * 60_000) throw badRequest('Cross-clamp time cannot be in the future');
  await db.query(`UPDATE donor_cases SET cross_clamp_at = $2, stage = 'RETRIEVAL', updated_at = now() WHERE id = $1`, [c.id, when.toISOString()]);
  await db.query(`UPDATE case_organs SET status = 'RETRIEVED', updated_at = now() WHERE case_id = $1 AND status = 'ACCEPTED'`, [c.id]);
  await audit(actorOf(req), 'case.cross_clamp', 'donor_case', c.id, { at: when.toISOString() });
  await touch(c);
  res.json({ ok: true });
});

caseRouter.post('/:id/close', requirePerm('donor.write'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  const b = parse(z.object({ outcome: z.enum(['CLOSED', 'NOT_PROCEEDING']), reason: z.string().min(3).max(500) }), req.body);
  const open = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM case_organs WHERE case_id = $1 AND status IN ('ALLOCATING','ACCEPTED','RETRIEVED','IN_TRANSIT')`, [c.id]);
  if (b.outcome === 'CLOSED' && (open?.n ?? 0) > 0) throw conflict('Some organs are still being allocated or transported');
  await db.query('UPDATE donor_cases SET stage = $2, stage_reason = $3, updated_at = now() WHERE id = $1', [c.id, b.outcome, b.reason]);
  await audit(actorOf(req), 'case.closed', 'donor_case', c.id, b);
  await touch(c);
  res.json({ ok: true });
});

// ---------------- Case room (shared chat between all hospitals on the case) ----------------
caseRouter.get('/:id/messages', requirePerm('donor.read'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await access(req, c);
  res.json(await db.query(`SELECT m.id, m.body, m.created_at, u.name AS author, o.name AS org FROM case_messages m JOIN users u ON u.id = m.user_id LEFT JOIN organizations o ON o.id = m.org_id WHERE m.case_id = $1 ORDER BY m.created_at`, [c.id]));
});

caseRouter.post('/:id/messages', requirePerm('donor.read'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  await access(req, c);
  const { body } = parse(z.object({ body: z.string().min(1).max(2000) }), req.body);
  const m = await db.one('INSERT INTO case_messages(case_id, user_id, org_id, body) VALUES ($1,$2,$3,$4) RETURNING id, created_at', [c.id, req.user!.id, req.user!.orgId, body]);
  await touch(c);
  res.status(201).json(m);
});

caseRouter.get('/:id/timeline', requirePerm('donor.read'), async (req, res) => {
  const c = await loadCase(String(req.params.id));
  const { full } = await access(req, c);
  if (!full && !hasPerm(req, 'audit.read')) throw forbidden();
  const organIds = (await db.query<{ id: string }>('SELECT id FROM case_organs WHERE case_id = $1', [c.id])).map((o) => o.id);
  const offerIds = (await db.query<{ id: string }>('SELECT id FROM offers WHERE case_organ_id = ANY($1)', [organIds])).map((o) => o.id);
  const rows = await db.query(
    `SELECT a.seq, a.ts, a.action, a.entity_type, a.data, u.name AS actor, o.name AS org FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN organizations o ON o.id = a.actor_org_id
      WHERE (a.entity_type = 'donor_case' AND a.entity_id = $1) OR (a.entity_type = 'case_organ' AND a.entity_id = ANY($2)) OR (a.entity_type = 'offer' AND a.entity_id = ANY($3))
      ORDER BY a.seq`,
    [c.id, organIds, offerIds],
  );
  res.json(rows);
});
