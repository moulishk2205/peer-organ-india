import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { boot, H, minimalPdf, userIn, type Ctx } from './helpers.js';

/**
 * End-to-end clinical workflows through the HTTP API, in order:
 * ICU alert → brainstem death rules → consent → organs → checklist → allocation → decline →
 * expiry job → acceptance → positive crossmatch → re-offer → cross clamp → transplant guard →
 * transplant; fast-track race; escalation; viability alerts; four-eyes discard; living donation
 * integrity; paired exchange; citizen update SMS nudges.
 */
let c: Ctx;
let runJobsOnce: () => Promise<void>;
const id: Record<string, string> = {};
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

async function uid(email: string) {
  return (await c.one<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).id;
}
async function pending(organId: string) {
  return c.db.query<{ id: string; hospital_id: string; rank: number; wave: number }>(`SELECT id, hospital_id, rank, wave FROM offers WHERE case_organ_id = $1 AND status = 'PENDING' ORDER BY rank`, [organId]);
}
async function agentFor(hospitalId: string, roles = ['TRANSPLANT_COORDINATOR']) {
  return c.login(await userIn(c, hospitalId, roles));
}
async function upload(agent: any, entityType: string, entityId: string, docType: string) {
  const r = await agent.post('/api/documents').set(H).field('entityType', entityType).field('entityId', entityId).field('docType', docType).attach('file', minimalPdf(docType), `${docType}.pdf`);
  expect(r.status, `upload ${docType}`).toBe(201);
  return r.body.id as string;
}

beforeAll(async () => {
  c = await boot();
  runJobsOnce = (await import('../src/jobs.js')).runJobsOnce;
  for (const e of ['admin.chennai', 'panel.chennai', 'neuro.chennai', 'icu.chennai', 'surgeon.chennai']) id[e] = await uid(`${e}@demo.in`);
}, 180_000);
afterAll(async () => {
  await c.db.close();
});

describe('deceased donation from ICU alert to transplant', () => {
  it('creates the ICU alert and records donor work-up data', async () => {
    const icu = await c.login('icu.chennai@demo.in');
    const r = await icu.post('/api/cases').set(H).send({ patientRef: 'WF-001', donorName: 'Workflow Donor', age: 28, sex: 'M', causeOfDeath: 'Road traffic accident', gcs: 3, isMlc: false, bloodGroup: 'O+', heightCm: 175, weightKg: 72 });
    expect(r.status).toBe(201);
    id.case = r.body.id;
    const coord = await c.login('coord.chennai@demo.in');
    const p = await coord.patch(`/api/cases/${id.case}`).set(H).send({ hla: { A: ['A2', 'A24'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }, virology: { hiv: 'NEG', hbsag: 'NEG', hcv: 'NEG' }, labs: { creatinine: 0.9 } });
    expect(p.status).toBe(200);
  });

  it('enforces the brainstem death certification rules', async () => {
    const neuro = await c.login('neuro.chennai@demo.in');
    const board = { inCharge: id['admin.chennai'], nominated: id['panel.chennai'], neuro: id['neuro.chennai'], treating: id['icu.chennai'] };
    const findings = { pupilsFixed: true, cornealReflexAbsent: true, oculocephalicAbsent: true, vestibuloOcularAbsent: true, gagCoughAbsent: true, motorResponseAbsent: true, apnoeaTestPositive: true, preconditionsMet: true };
    const post = (b: object) => neuro.post(`/api/cases/${id.case}/brain-death-tests`).set(H).send(b);
    expect((await post({ testNo: 1, performedAt: hoursAgo(7), board, findings })).status).toBe(409); // testing not started
    const icu = await c.login('icu.chennai@demo.in');
    expect((await icu.post(`/api/cases/${id.case}/begin-testing`).set(H).send({})).status).toBe(200);
    expect((await post({ testNo: 2, performedAt: hoursAgo(1), board, findings })).status).toBe(400); // test 1 first
    expect((await post({ testNo: 1, performedAt: hoursAgo(7), board: { ...board, inCharge: id['panel.chennai'] }, findings })).status).toBe(400); // 4 distinct
    expect((await post({ testNo: 1, performedAt: hoursAgo(7), board: { ...board, treating: id['surgeon.chennai'] }, findings })).status).toBe(400); // no transplant team
    expect((await post({ testNo: 1, performedAt: new Date(Date.now() + 3600_000).toISOString(), board, findings })).status).toBe(400); // future
    const lab = await c.login('lab.chennai@demo.in');
    expect((await lab.post(`/api/cases/${id.case}/brain-death-tests`).set(H).send({ testNo: 1, performedAt: hoursAgo(7), board, findings })).status).toBe(403);
    expect((await post({ testNo: 1, performedAt: hoursAgo(7), board, findings })).body.result).toBe('CONFIRMED');
    expect((await post({ testNo: 2, performedAt: hoursAgo(3), board, findings })).status).toBe(400); // only 4 h apart
    expect((await post({ testNo: 2, performedAt: new Date().toISOString(), board, findings })).body.result).toBe('CONFIRMED');
    expect((await c.one<{ stage: string }>('SELECT stage FROM donor_cases WHERE id = $1', [id.case])).stage).toBe('FAMILY_CONSENT');
  });

  it('records consent, lists only consented organs, and blocks allocation until documents are verified', async () => {
    const coord = await c.login('coord.chennai@demo.in');
    const cons = await coord.post(`/api/cases/${id.case}/consent`).set(H).send({ decision: 'GRANTED', consenterName: 'Workflow Parent', consenterPhone: '9000077777', relationship: 'Mother', organsConsented: ['KIDNEY', 'LIVER', 'INTESTINE'], counsellorName: 'Grief counsellor', carePreferences: { faith: 'Hindu', bodyReleaseUrgency: 'BEFORE_SUNSET' } });
    expect(cons.status).toBe(200);
    expect((await coord.post(`/api/cases/${id.case}/organs`).set(H).send({ organs: [{ organ: 'HEART' }] })).status).toBe(400); // not consented
    const o = await coord.post(`/api/cases/${id.case}/organs`).set(H).send({ organs: [{ organ: 'KIDNEY', laterality: 'LEFT' }, { organ: 'KIDNEY', laterality: 'RIGHT' }, { organ: 'LIVER' }, { organ: 'INTESTINE' }] });
    expect(o.status).toBe(201);
    for (const x of o.body) id[`${x.organ}${x.laterality ? '_' + x.laterality : ''}`] = x.id;
    const blocked = await coord.post(`/api/cases/${id.case}/ready`).set(H).send({});
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.body.error.details)).toMatch(/Form 10/);
    const d10 = await upload(coord, 'donor_case', id.case, 'FORM_10_BRAIN_STEM_DEATH');
    const d8 = await upload(coord, 'donor_case', id.case, 'FORM_8_FAMILY_CONSENT');
    expect((await coord.post(`/api/documents/${d10}/verify`).set(H).send({ approve: true })).status).toBe(403); // four eyes
    const coord2 = await c.login('coord2.chennai@demo.in');
    for (const d of [d10, d8]) expect((await coord2.post(`/api/documents/${d}/verify`).set(H).send({ approve: true })).status).toBe(200);
    const sig = await coord2.get(`/api/documents/${d10}/signature`);
    expect(sig.body).toMatchObject({ signed: true, valid: true });
    expect((await coord.post(`/api/cases/${id.case}/ready`).set(H).send({})).status).toBe(200);
  });

  it('allocates, requires a reason to decline and moves to the next patient', async () => {
    const coord = await c.login('coord.chennai@demo.in');
    const run = await coord.post(`/api/allocation/organs/${id.KIDNEY_LEFT}/run`).set(H).send({});
    expect(run.status).toBe(200);
    expect(run.body.ranked.length).toBeGreaterThan(3);
    expect((await coord.post(`/api/allocation/organs/${id.KIDNEY_LEFT}/run`).set(H).send({})).status).toBe(409); // already allocating
    const [o1] = await pending(id.KIDNEY_LEFT);
    const h1 = await agentFor(o1.hospital_id);
    expect((await h1.post(`/api/offers/${o1.id}/respond`).set(H).send({ accept: false })).status).toBe(400);
    expect((await h1.post(`/api/offers/${o1.id}/respond`).set(H).send({ accept: false, code: 'OTHER' })).status).toBe(400);
    expect((await h1.post(`/api/offers/${o1.id}/respond`).set(H).send({ accept: false, code: 'DONOR_AGE' })).status).toBe(200);
    const [o2] = await pending(id.KIDNEY_LEFT);
    expect(o2.id).not.toBe(o1.id);
    expect(o2.rank).toBeGreaterThan(o1.rank);
    id.o2 = o2.id;
  });

  it('expires unanswered offers in the background job and dispatches the next', async () => {
    await c.db.query(`UPDATE offers SET expires_at = now() - interval '1 minute' WHERE id = $1`, [id.o2]);
    await runJobsOnce();
    expect((await c.one<{ status: string }>('SELECT status FROM offers WHERE id = $1', [id.o2])).status).toBe('EXPIRED');
    const [o3] = await pending(id.KIDNEY_LEFT);
    expect(o3).toBeTruthy();
    id.o3 = o3.id;
  });

  it('re-opens allocation when the crossmatch is positive', async () => {
    const o3 = await c.one<{ hospital_id: string }>('SELECT hospital_id FROM offers WHERE id = $1', [id.o3]);
    const acc = await agentFor(o3.hospital_id);
    expect((await acc.post(`/api/offers/${id.o3}/respond`).set(H).send({ accept: true })).status).toBe(200);
    expect((await acc.post(`/api/offers/${id.o3}/respond`).set(H).send({ accept: true })).status).toBe(409);
    const lab = await agentFor(o3.hospital_id, ['HLA_LAB']);
    expect((await lab.post(`/api/offers/${id.o3}/crossmatch`).set(H).send({ result: 'POSITIVE', method: 'CDC' })).status).toBe(200);
    expect((await c.one<{ status: string }>('SELECT status FROM offers WHERE id = $1', [id.o3])).status).toBe('CROSSMATCH_POSITIVE');
    expect((await c.one<{ status: string; recipient_id: string | null }>('SELECT status, recipient_id FROM case_organs WHERE id = $1', [id.KIDNEY_LEFT]))).toMatchObject({ status: 'ALLOCATING', recipient_id: null });
    const [o4] = await pending(id.KIDNEY_LEFT);
    expect(o4).toBeTruthy();
    id.o4 = o4.id;
  });

  it('blocks the transplant until a negative crossmatch, then completes it and drafts family updates', async () => {
    const o4 = await c.one<{ hospital_id: string; recipient_id: string }>('SELECT hospital_id, recipient_id FROM offers WHERE id = $1', [id.o4]);
    const acc = await agentFor(o4.hospital_id);
    expect((await acc.post(`/api/offers/${id.o4}/respond`).set(H).send({ accept: true })).status).toBe(200);
    const coord = await c.login('coord.chennai@demo.in');
    expect((await coord.post(`/api/cases/${id.case}/cross-clamp`).set(H).send({})).status).toBe(200);
    expect((await coord.post(`/api/cases/${id.case}/cross-clamp`).set(H).send({})).status).toBe(409);
    expect((await acc.post(`/api/logistics/organs/${id.KIDNEY_LEFT}/transplanted`).set(H).send({})).status).toBe(409);
    const lab = await agentFor(o4.hospital_id, ['HLA_LAB']);
    expect((await lab.post(`/api/offers/${id.o4}/crossmatch`).set(H).send({ result: 'NEGATIVE', method: 'FLOW' })).status).toBe(200);
    expect((await acc.post(`/api/logistics/organs/${id.KIDNEY_LEFT}/transplanted`).set(H).send({})).status).toBe(200);
    expect((await c.one<{ status: string }>('SELECT status FROM recipients WHERE id = $1', [o4.recipient_id])).status).toBe('TRANSPLANTED');
    const drafts = await c.db.query<{ audience: string; trigger: string }>(`SELECT audience, trigger FROM citizen_updates WHERE status = 'DRAFT' AND entity_id = ANY($1)`, [[o4.recipient_id, id.case]]);
    expect(drafts.map((d) => d.trigger).sort()).toEqual(expect.arrayContaining(['gift_used_KIDNEY', 'offer_accepted', 'transplanted']));
    // Nothing is visible to the family until a coordinator publishes it.
    const fam = await c.db.query(`SELECT id FROM citizen_updates WHERE entity_id = $1 AND status = 'PUBLISHED'`, [id.case]);
    expect(fam).toEqual([]);
  });

  it('sends parallel fast-track offers and lets exactly one hospital win a simultaneous accept', async () => {
    const coord = await c.login('coord.chennai@demo.in');
    expect((await coord.post(`/api/allocation/organs/${id.LIVER}/run`).set(H).send({})).status).toBe(200);
    await c.db.query(`UPDATE allocation_runs SET fast_track = true WHERE case_organ_id = $1`, [id.LIVER]);
    const [first] = await pending(id.LIVER);
    const h = await agentFor(first.hospital_id);
    expect((await h.post(`/api/offers/${first.id}/respond`).set(H).send({ accept: false, code: 'LOGISTICS' })).status).toBe(200);
    const wave = await pending(id.LIVER);
    expect(wave.length).toBeGreaterThanOrEqual(2);
    expect(new Set(wave.map((w) => w.wave)).size).toBe(1);
    const [a, b] = wave;
    const [ra, rb] = await Promise.all([
      agentFor(a.hospital_id).then((x) => x.post(`/api/offers/${a.id}/respond`).set(H).send({ accept: true })),
      agentFor(b.hospital_id).then((x) => x.post(`/api/offers/${b.id}/respond`).set(H).send({ accept: true })),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const statuses = await c.db.query<{ status: string }>(`SELECT status FROM offers WHERE case_organ_id = $1 AND wave = $2`, [id.LIVER, a.wave]);
    expect(statuses.filter((s) => s.status === 'ACCEPTED')).toHaveLength(1);
    expect(statuses.filter((s) => s.status === 'PENDING')).toHaveLength(0);
  });

  it('raises a viability alert when an organ has under a quarter of its window left', async () => {
    await c.db.query(`UPDATE donor_cases SET cross_clamp_at = now() - interval '10 hours' WHERE id = $1`, [id.case]);
    await runJobsOnce();
    const q = await c.one<{ quality: any }>('SELECT quality FROM case_organs WHERE id = $1', [id.LIVER]);
    expect(q.quality.viabilityAlert).toBe('low');
    const n = await c.one<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE type = 'viability' AND title LIKE '%LIVER%'`);
    expect(n.n).toBeGreaterThan(0);
    await runJobsOnce(); // alert is raised once, not on every tick
    const n2 = await c.one<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE type = 'viability' AND title LIKE '%LIVER%'`);
    expect(n2.n).toBe(n.n);
  });

  it('escalates to ROTTO / NOTTO when no in-state patient is eligible', async () => {
    await c.db.query(`UPDATE recipients SET status = 'REMOVED' WHERE organ = 'INTESTINE'`);
    await c.db.query(`UPDATE donor_cases SET cross_clamp_at = now() - interval '1 hour' WHERE id = $1`, [id.case]);
    const coord = await c.login('coord.chennai@demo.in');
    const r = await coord.post(`/api/allocation/organs/${id.INTESTINE}/run`).set(H).send({});
    expect(r.status).toBe(200);
    expect(r.body.ranked).toEqual([]);
    expect((await c.one<{ status: string }>('SELECT status FROM case_organs WHERE id = $1', [id.INTESTINE])).status).toBe('ESCALATED');
    expect(await c.one(`SELECT 1 AS x FROM audit_log WHERE action = 'allocation.escalated' AND entity_id = $1`, [id.INTESTINE])).toBeTruthy();
  });

  it('needs a second person to discard an organ', async () => {
    const coord = await c.login('coord.chennai@demo.in');
    expect((await coord.post(`/api/allocation/organs/${id.KIDNEY_RIGHT}/discard`).set(H).send({ reason: 'short' })).status).toBe(400);
    const a = await coord.post(`/api/allocation/organs/${id.KIDNEY_RIGHT}/discard`).set(H).send({ reason: 'Severe arteriosclerosis seen on back table inspection' });
    expect(a.status).toBe(202);
    expect((await coord.post(`/api/allocation/organs/${id.KIDNEY_RIGHT}/discard`).set(H).send({ reason: 'Severe arteriosclerosis seen on back table inspection' })).status).toBe(409); // duplicate
    expect((await coord.post(`/api/approvals/${a.body.id}/decide`).set(H).send({ approve: true })).status).toBe(403);
    const kovai = await c.login('coord.kovai@demo.in');
    expect((await kovai.post(`/api/approvals/${a.body.id}/decide`).set(H).send({ approve: true })).status).toBe(403); // other hospital
    const coord2 = await c.login('coord2.chennai@demo.in');
    expect((await coord2.post(`/api/approvals/${a.body.id}/decide`).set(H).send({ approve: false })).status).toBe(400); // reason needed to reject
    expect((await coord2.post(`/api/approvals/${a.body.id}/decide`).set(H).send({ approve: true })).status).toBe(200);
    expect((await c.one<{ status: string }>('SELECT status FROM case_organs WHERE id = $1', [id.KIDNEY_RIGHT])).status).toBe('DISCARDED');
  });

  it('keeps an unbroken audit chain across the whole journey', async () => {
    const sotto = await c.login('sotto@demo.in');
    const v = (await sotto.get('/api/audit/verify')).body;
    expect(v.ok).toBe(true);
    const t = (await sotto.get(`/api/cases/${id.case}/timeline`)).body.map((x: any) => x.action);
    for (const a of ['case.alert', 'case.brain_death_test', 'case.consent', 'allocation.run', 'offer.declined', 'offer.expired', 'offer.accepted', 'crossmatch.recorded', 'case.cross_clamp', 'organ.transplanted']) expect(t, a).toContain(a);
  });
});

describe('living donation integrity', () => {
  it('flags a repeat donor and blocks committee approval until the flag is resolved', async () => {
    const coord = await c.login('coord.chennai@demo.in');
    const recips = await c.db.query<{ id: string }>(`SELECT r.id FROM recipients r JOIN organizations o ON o.id = r.hospital_id WHERE o.short_code = 'CCMH' AND r.organ = 'KIDNEY' AND r.status = 'ACTIVE' ORDER BY r.registry_id LIMIT 2`);
    const base = { donorName: 'Repeat Donor', donorDob: '1988-05-05', donorSex: 'M', donorBloodGroup: 'O+', donorAadhaar: '345678901238' };
    expect((await coord.post('/api/living/pairs').set(H).send({ ...base, recipientId: recips[0].id, relationship: 'BROTHER' })).status).toBe(201);
    const p2 = await coord.post('/api/living/pairs').set(H).send({ ...base, recipientId: recips[1].id, relationship: 'FRIEND' });
    expect(p2.status).toBe(201);
    expect(p2.body.category).toBe('OTHER');
    const flags = await c.db.query<{ code: string; severity: string; id: string }>(`SELECT id, code, severity FROM risk_flags WHERE entity_id = $1`, [p2.body.id]);
    expect(flags.map((f) => f.code)).toEqual(expect.arrayContaining(['REPEAT_DONOR', 'UNRELATED_DONOR']));
    expect(flags.find((f) => f.code === 'REPEAT_DONOR')!.severity).toBe('HIGH');

    expect((await coord.post(`/api/living/pairs/${p2.body.id}/hearing`).set(H).send({ scheduledAt: new Date(Date.now() + 86400_000).toISOString(), venue: 'SOTTO Hall' })).status).toBe(400); // documents first
    const coord2 = await c.login('coord2.chennai@demo.in');
    for (const t of ['FORM_3_OTHER', 'RELATIONSHIP_PROOF', 'DONOR_FITNESS', 'IDENTITY_PROOF']) {
      const d = await upload(coord, 'living_pair', p2.body.id, t);
      expect((await coord2.post(`/api/documents/${d}/verify`).set(H).send({ approve: true })).status).toBe(200);
    }
    const hearing = await coord.post(`/api/living/pairs/${p2.body.id}/hearing`).set(H).send({ scheduledAt: new Date(Date.now() + 86400_000).toISOString(), venue: 'SOTTO Hall' });
    expect(hearing.status).toBe(201);

    const members = (await c.db.query<{ id: string }>(`SELECT id FROM users WHERE 'AUTH_COMMITTEE' = ANY(roles) ORDER BY email`)).map((m) => m.id);
    const committee = await c.login('committee1@demo.in');
    const decide = (b: object) => committee.post(`/api/living/hearings/${hearing.body.id}/decision`).set(H).send(b);
    const notes = 'Interviewed donor and recipient separately; relationship explained.';
    expect((await decide({ decision: 'APPROVED', notes, members: members.slice(0, 2) })).status).toBe(400); // fewer than 3
    expect((await decide({ decision: 'APPROVED', notes, members })).status).toBe(409); // HIGH flag open
    const sotto = await c.login('sotto@demo.in');
    const repeat = flags.find((f) => f.code === 'REPEAT_DONOR')!;
    expect((await sotto.post(`/api/flags/${repeat.id}/resolve`).set(H).send({ resolution: 'short' })).status).toBe(400);
    expect((await sotto.post(`/api/flags/${repeat.id}/resolve`).set(H).send({ resolution: 'First pair withdrawn; police verification found no payment.' })).status).toBe(200);
    expect((await decide({ decision: 'APPROVED', notes, members })).status).toBe(400); // unrelated donor needs a video record
    expect((await decide({ decision: 'APPROVED', notes, members, videoRef: 'VID-2026-0042' })).status).toBe(200);
    expect((await c.one<{ status: string }>('SELECT status FROM living_pairs WHERE id = $1', [p2.body.id])).status).toBe('APPROVED');
    const drafts = await c.db.query<{ audience: string }>(`SELECT audience FROM citizen_updates WHERE trigger = 'committee_APPROVED' AND status = 'DRAFT'`);
    expect(drafts.map((d) => d.audience).sort()).toEqual(['LIVING_DONOR', 'RECIPIENT']);
  });
});

describe('paired exchange', () => {
  it('finds swaps, needs a second officer, and drafts updates for every family', async () => {
    const sotto = await c.login('sotto@demo.in');
    const run = await sotto.post('/api/exchange/run').set(H).send({});
    expect(run.status).toBe(201);
    const pairsInRun: string[] = run.body.run.cycles.flatMap((x: any) => x.pairs);
    expect(pairsInRun.length).toBe(run.body.run.stats.transplants);
    expect(new Set(pairsInRun).size).toBe(pairsInRun.length);
    for (const cy of run.body.run.cycles) expect(cy.size).toBeLessThanOrEqual(3);
    expect((await sotto.post(`/api/approvals/${run.body.approval.id}/decide`).set(H).send({ approve: true })).status).toBe(403);
    const sotto2 = await c.login('sotto2@demo.in');
    expect((await sotto2.post(`/api/approvals/${run.body.approval.id}/decide`).set(H).send({ approve: true })).status).toBe(200);
    const matched = await c.one<{ n: number }>(`SELECT count(*)::int AS n FROM living_pairs WHERE id = ANY($1) AND status = 'EXCHANGE_MATCHED'`, [pairsInRun]);
    expect(matched.n).toBe(pairsInRun.length);
    const drafts = await c.one<{ n: number }>(`SELECT count(*)::int AS n FROM citizen_updates WHERE trigger = 'exchange_matched' AND status = 'DRAFT'`);
    expect(drafts.n).toBe(pairsInRun.length * 2);
  });
});

describe('citizen update delivery', () => {
  it('publishing sends a content free SMS nudge to the patient’s phone', async () => {
    const integrations = await import('../src/integrations/index.js');
    const spy = vi.spyOn(integrations.sms, 'send');
    const r = await c.one<{ id: string; phone: string }>(`SELECT r.id, r.phone FROM recipients r JOIN organizations o ON o.id = r.hospital_id WHERE o.short_code = 'CCMH' AND r.phone IS NOT NULL AND r.status = 'ACTIVE' LIMIT 1`);
    const coord = await c.login('coord.chennai@demo.in');
    const body = 'Your creatinine was 1.4 and the biopsy showed mild rejection; we are adjusting tacrolimus.';
    expect((await coord.post('/api/updates').set(H).send({ audience: 'RECIPIENT', entityId: r.id, kind: 'ACTION', title: 'Medicine change', body })).status).toBe(201);
    const call = spy.mock.calls.find(([to]) => to === r.phone);
    expect(call).toBeTruthy();
    expect(call![1]).not.toMatch(/creatinine|biopsy|rejection|tacrolimus|Medicine change/i);
    expect(call![1]).toMatch(/new .*update/i);
    spy.mockRestore();
  });
});
