import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { boot, H, type Ctx } from './helpers.js';
import {
  emergencyUnitBlocker, evaluateQc, expiryAfterIrradiation, interpretGrouping, irradiationBlocker, isbtCheckChar, leukoreductionBlocker, makeDin, qcRequired, returnDecision,
} from '../src/domain/blood-lab.js';

const day = 86400_000;

// ------------------------------------------------------------------ pure rules
describe('laboratory grouping', () => {
  const r = (antiA: boolean, antiB: boolean, antiD: boolean, aCells: boolean, bCells: boolean, oCells = false) => interpretGrouping({ antiA, antiB, antiD, aCells, bCells, oCells });
  it('reads concordant forward and reverse groups', () => {
    expect(r(true, false, true, false, true).group).toBe('A+');
    expect(r(false, true, false, true, false).group).toBe('B-');
    expect(r(true, true, true, false, false).group).toBe('AB+');
    expect(r(false, false, true, true, true).group).toBe('O+');
  });
  it('detects the Bombay phenotype from anti-H in plasma', () => {
    expect(r(false, false, true, true, true, true).group).toBe('Oh+');
  });
  it('flags a forward / reverse discrepancy instead of guessing', () => {
    const g = r(true, false, true, true, true);
    expect(g.group).toBeNull();
    expect(g.discrepancy).toMatch(/Forward group A does not match reverse group O/);
  });
});

describe('ISBT 128', () => {
  it('builds 13 character DINs with a Mod 37-2 check character', () => {
    const din = makeDin('T9901', 2026, 123);
    expect(din).toBe('T990126000123');
    const c = isbtCheckChar(din);
    expect(c).toMatch(/^[0-9A-Z*]$/);
    expect(isbtCheckChar(din)).toBe(c);
    expect(isbtCheckChar('T990126000124')).not.toBe(c);
    expect(() => makeDin('bad', 2026, 1)).toThrow();
  });
});

describe('processing, QC, returns and emergency release rules', () => {
  const now = new Date('2026-06-15T10:00:00Z');
  it('irradiation limits and shortened red cell expiry', () => {
    const collected = new Date('2026-06-10T10:00:00Z');
    expect(irradiationBlocker('PRBC', collected, now)).toBeNull();
    expect(irradiationBlocker('PRBC', new Date('2026-05-20T10:00:00Z'), now)).toMatch(/14 days/);
    expect(irradiationBlocker('FFP', collected, now)).toMatch(/do not need/);
    const exp = expiryAfterIrradiation('PRBC', collected, now, new Date(collected.getTime() + 42 * day));
    expect(exp.toISOString()).toBe(new Date(now.getTime() + 14 * day).toISOString());
    expect(leukoreductionBlocker('PRBC', new Date(now.getTime() - 50 * 3600_000), now)).toMatch(/48 hours/);
  });
  it('QC specifications and sample size', () => {
    expect(evaluateQc('PLATELETS', { plateletCount: 5.2, pH: 6.8 }).pass).toBe(true);
    expect(evaluateQc('PLATELETS', { plateletCount: 3.9, pH: 6.8 }).failures[0]).toMatch(/below 4.5/);
    expect(evaluateQc('CRYO', { factorVIII: 90 }).failures[0]).toMatch(/not measured/);
    expect(qcRequired(0)).toBe(0);
    expect(qcRequired(3)).toBe(3);
    expect(qcRequired(250)).toBe(4);
    expect(qcRequired(1000)).toBe(10);
  });
  it('returned units', () => {
    expect(returnDecision('PRBC', { minutesOut: 20, storedCorrectly: false, sealIntact: true }).restock).toBe(true);
    expect(returnDecision('PRBC', { minutesOut: 120, storedCorrectly: true, sealIntact: true }).restock).toBe(true);
    expect(returnDecision('PRBC', { minutesOut: 120, storedCorrectly: false, sealIntact: true }).restock).toBe(false);
    expect(returnDecision('PRBC', { minutesOut: 5, storedCorrectly: true, sealIntact: false }).restock).toBe(false);
    expect(returnDecision('FFP', { minutesOut: 5, storedCorrectly: true, sealIntact: true }).restock).toBe(false);
  });
  it('emergency release allows only O negative without a confirmed group', () => {
    expect(emergencyUnitBlocker('PRBC', 'O-', 'A+', false)).toBeNull();
    expect(emergencyUnitBlocker('PRBC', 'O+', 'A+', false)).toMatch(/O negative/);
    expect(emergencyUnitBlocker('PRBC', 'A+', 'A+', true)).toBeNull();
    expect(emergencyUnitBlocker('PRBC', 'O-', 'Oh+', false)).toMatch(/Bombay/);
  });
});

// ------------------------------------------------------------------ API
describe('blood centre operations API', () => {
  let ctx: Ctx;
  let bank: ReturnType<typeof request.agent>;
  let coord: ReturnType<typeof request.agent>;
  let chennaiBank: string;
  let seq = 0;
  beforeAll(async () => {
    ctx = await boot();
    bank = await ctx.login('bank.chennai@demo.in');
    coord = await ctx.login('coord.chennai@demo.in');
    chennaiBank = (await ctx.one<any>(`SELECT org_id FROM users WHERE email = 'bank.chennai@demo.in'`)).org_id;
  }, 180_000);

  const pre = { hb: 13.4, weightKg: 64, systolic: 120, diastolic: 78, pulse: 76, tempC: 36.7 };
  const clear = { hiv: 'NONREACTIVE', hbv: 'NONREACTIVE', hcv: 'NONREACTIVE', syphilis: 'NONREACTIVE', malaria: 'NONREACTIVE' };
  const reactions = (g: string) => {
    const abo = g.replace(/[+-]/, '');
    return { antiA: abo.includes('A'), antiB: abo.includes('B'), antiD: g.endsWith('+'), aCells: abo === 'B' || abo === 'O', bCells: abo === 'A' || abo === 'O', antibodyScreen: 'NEGATIVE' };
  };
  const newDonor = async (group = 'O+', verified = true) => {
    seq += 1;
    const u = await ctx.one<{ id: string }>(`INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district) VALUES ('CITIZEN',$1,$2,'{CITIZEN}', now(), '1990-01-01','M','Chennai') RETURNING id`, [`Ops Donor ${seq}`, `71${String(10_000_000 + seq)}`]);
    return ctx.one<{ id: string }>(`INSERT INTO blood_donors(user_id, donor_no, blood_group, group_verified, weight_kg, district) VALUES ($1,$2,$3,$4,70,'Chennai') RETURNING id`, [u.id, `OPS-BD-${seq}`, group, verified]);
  };
  const collect = async (donorId: string, components = ['PRBC', 'FFP']) => {
    const dn = (await bank.post('/api/blood/bank/donations').set(H).send({ donorId, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: `OPS-${seq}`, preScreening: pre })).body;
    expect(dn.din).toMatch(/^T9901\d{8}$/);
    await bank.post(`/api/blood/bank/donations/${dn.id}/components`).set(H).send({ components });
    return dn;
  };
  /** A released PRBC unit of the group, in the Chennai centre's stock. */
  const redCells = async (group: string) => {
    const d = await newDonor(group);
    const dn = await collect(d.id, ['PRBC']);
    await bank.post(`/api/blood/bank/donations/${dn.id}/screening`).set(H).send(clear);
    const g = await bank.post(`/api/blood/bank/donations/${dn.id}/grouping`).set(H).send(reactions(group));
    expect(g.body.status).toBe('RELEASED');
    return ctx.one<any>(`SELECT * FROM blood_units WHERE donation_id = $1`, [dn.id]);
  };
  const request_ = async (body: Record<string, unknown>) => {
    const r = await coord.post('/api/blood/requests').set(H).send({ patientRef: `IP-OPS-${++seq}`, units: 1, indication: 'Operations test', ...body });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };

  it('grouping: an unverified donor gets a confirmed group; a discrepancy holds the units', async () => {
    const d = await newDonor('B+', false);
    const dn = await collect(d.id);
    await bank.post(`/api/blood/bank/donations/${dn.id}/screening`).set(H).send(clear);
    const g = await bank.post(`/api/blood/bank/donations/${dn.id}/grouping`).set(H).send(reactions('A+'));
    expect(g.body.group).toBe('A+');
    expect((await ctx.one<any>(`SELECT blood_group, group_verified FROM blood_donors WHERE id = $1`, [d.id]))).toMatchObject({ blood_group: 'A+', group_verified: true });
    expect((await ctx.db.query<any>(`SELECT DISTINCT blood_group FROM blood_units WHERE donation_id = $1`, [dn.id])).map((x: any) => x.blood_group)).toEqual(['A+']);

    const v = await newDonor('O+', true);
    const dn2 = await collect(v.id);
    await bank.post(`/api/blood/bank/donations/${dn2.id}/screening`).set(H).send(clear);
    const bad = await bank.post(`/api/blood/bank/donations/${dn2.id}/grouping`).set(H).send(reactions('B+'));
    expect(bad.body.discrepancy).toMatch(/differs/);
    expect(bad.body.status).toBe('ON_HOLD');
    expect((await ctx.one<any>(`SELECT status FROM blood_donations WHERE id = $1`, [dn2.id])).status).toBe('QUARANTINE');
  });

  it('a positive antibody screen withholds plasma but keeps red cells', async () => {
    const d = await newDonor('O+');
    const dn = await collect(d.id, ['PRBC', 'FFP']);
    await bank.post(`/api/blood/bank/donations/${dn.id}/screening`).set(H).send(clear);
    await bank.post(`/api/blood/bank/donations/${dn.id}/grouping`).set(H).send({ ...reactions('O+'), antibodyScreen: 'POSITIVE' });
    const units = await ctx.db.query<any>(`SELECT component, status FROM blood_units WHERE donation_id = $1 ORDER BY component`, [dn.id]);
    expect(units).toEqual([{ component: 'FFP', status: 'DISCARDED' }, { component: 'PRBC', status: 'AVAILABLE' }]);
  });

  it('prints an ISBT 128 label for a released unit only', async () => {
    const u = await redCells('O+');
    const pdf = await bank.get(`/api/blood/bank/units/${u.id}/label.pdf`).set(H).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    const q = await ctx.one<any>(`SELECT u.id FROM blood_units u WHERE u.status = 'QUARANTINE' AND u.bank_id = $1 LIMIT 1`, [chennaiBank]);
    if (q) expect((await bank.get(`/api/blood/bank/units/${q.id}/label.pdf`).set(H)).status).toBe(409);
  });

  it('irradiation shortens expiry; requests needing irradiated blood only get irradiated units', async () => {
    const plain = await redCells('AB+');
    const irr = await redCells('AB+');
    const p = await bank.post(`/api/blood/bank/units/${irr.id}/process`).set(H).send({ process: 'IRRADIATE' });
    expect(p.status).toBe(200);
    expect(new Date(p.body.expires_at).getTime()).toBeLessThan(new Date(irr.expires_at).getTime());
    expect((await bank.post(`/api/blood/bank/units/${irr.id}/process`).set(H).send({ process: 'IRRADIATE' })).status).toBe(409);
    const r = await request_({ patientBloodGroup: 'AB+', component: 'PRBC', urgency: 'URGENT', specialRequirements: ['IRRADIATED'] });
    const comp = (await bank.get(`/api/blood/requests/${r.id}/compatible`).set(H)).body.map((x: any) => x.id);
    expect(comp).toContain(irr.id);
    expect(comp).not.toContain(plain.id);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [plain.id], crossmatch: 'COMPATIBLE' })).status).toBe(400);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [irr.id], crossmatch: 'COMPATIBLE' })).status).toBe(200);
  });

  it('emergency release: O negative only, logged, then the crossmatch afterwards', async () => {
    const oneg = await redCells('O-');
    const opos = await redCells('O+');
    const routine = await request_({ patientBloodGroup: 'A+', component: 'PRBC', urgency: 'ROUTINE' });
    expect((await bank.post(`/api/blood/requests/${routine.id}/issue`).set(H).send({ unitIds: [oneg.id], crossmatch: 'EMERGENCY_UNCROSSMATCHED', emergency: { authorisedBy: 'Dr Test', groupConfirmed: false } })).status).toBe(400);
    const r = await request_({ patientBloodGroup: 'A+', component: 'PRBC', urgency: 'EMERGENCY', units: 2 });
    const em = { authorisedBy: 'Dr. Fathima Basha', groupConfirmed: false };
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [opos.id], crossmatch: 'EMERGENCY_UNCROSSMATCHED', emergency: em })).status).toBe(400);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [oneg.id], crossmatch: 'EMERGENCY_UNCROSSMATCHED' })).status).toBe(400);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [oneg.id], crossmatch: 'EMERGENCY_UNCROSSMATCHED', emergency: em })).status).toBe(200);
    const after = await ctx.one<any>(`SELECT emergency_release, crossmatch_pending, emergency_authorised_by FROM blood_requests WHERE id = $1`, [r.id]);
    expect(after).toMatchObject({ emergency_release: true, crossmatch_pending: true, emergency_authorised_by: em.authorisedBy });
    const x = await bank.post(`/api/blood/requests/${r.id}/post-crossmatch`).set(H).send({ result: 'INCOMPATIBLE', notes: 'Anti-K detected' });
    expect(x.status).toBe(200);
    expect((await ctx.one<any>(`SELECT crossmatch FROM blood_units WHERE id = $1`, [oneg.id])).crossmatch).toBe('INCOMPATIBLE_AFTER_RELEASE');
    expect((await ctx.one<any>(`SELECT count(*)::int AS n FROM haemovigilance WHERE description LIKE $1`, [`%${r.request_no}%`])).n).toBe(1);
    expect((await bank.post(`/api/blood/requests/${r.id}/post-crossmatch`).set(H).send({ result: 'COMPATIBLE' })).status).toBe(409);
  });

  it('returns: restocked within 30 minutes, discarded when the cold chain was lost', async () => {
    const a = await redCells('B+');
    const b = await redCells('B+');
    const r = await request_({ patientBloodGroup: 'B+', component: 'PRBC', urgency: 'URGENT', units: 2 });
    await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [a.id, b.id], crossmatch: 'COMPATIBLE' });
    const ok = await bank.post(`/api/blood/bank/units/${a.id}/return`).set(H).send({ minutesOut: 20, storedCorrectly: false, sealIntact: true });
    expect(ok.body.restocked).toBe(true);
    expect((await ctx.one<any>(`SELECT status, request_id FROM blood_units WHERE id = $1`, [a.id]))).toMatchObject({ status: 'AVAILABLE', request_id: null });
    const no = await bank.post(`/api/blood/bank/units/${b.id}/return`).set(H).send({ minutesOut: 90, storedCorrectly: false, sealIntact: true });
    expect(no.body.restocked).toBe(false);
    expect((await ctx.one<any>(`SELECT units_returned FROM blood_requests WHERE id = $1`, [r.id])).units_returned).toBe(2);
  });

  it('bedside record: refuses the wrong patient, records a reaction and links it to the unit', async () => {
    const u = await redCells('O+');
    const r = await request_({ patientBloodGroup: 'O+', component: 'PRBC', urgency: 'URGENT' });
    await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [u.id], crossmatch: 'COMPATIBLE' });
    const v = { temp: 36.8, pulse: 80, systolic: 118, diastolic: 76 };
    const base = { unitNo: u.unit_no, checkedBy: 'Nurse A and Dr B', preVitals: v, startedAt: new Date(Date.now() - 3600_000).toISOString(), outcome: 'STOPPED' };
    const wrong = await coord.post('/api/blood/transfusions').set(H).send({ ...base, patientRef: 'IP-SOMEONE-ELSE', reaction: { severity: 'MILD', description: 'Chills and rigors after 15 minutes' } });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/STOP/);
    expect((await coord.post('/api/blood/transfusions').set(H).send({ ...base, patientRef: r.patient_ref })).status).toBe(400); // stopped needs a reaction
    const ok = await coord.post('/api/blood/transfusions').set(H).send({ ...base, patientRef: r.patient_ref, postVitals: { ...v, temp: 38.4 }, reaction: { severity: 'MODERATE', description: 'Fever 38.4 and chills after 15 minutes; stopped.' } });
    expect(ok.status).toBe(201);
    expect(ok.body.reaction_id).toBeTruthy();
    expect((await coord.post('/api/blood/transfusions').set(H).send({ ...base, patientRef: r.patient_ref, outcome: 'COMPLETED' })).status).toBe(409);
    expect((await bank.post(`/api/blood/bank/units/${u.id}/return`).set(H).send({ minutesOut: 5, storedCorrectly: true, sealIntact: true })).status).toBe(409);
    const other = await ctx.login('coord.kovai@demo.in');
    expect((await other.post('/api/blood/transfusions').set(H).send({ ...base, patientRef: r.patient_ref, outcome: 'COMPLETED' })).status).toBe(404);
  });

  it('storage: an out of range reading holds units; a decision releases them', async () => {
    const st = (await bank.get('/api/blood/bank/storage').set(H)).body.storage.find((s: any) => s.kind === 'RED_CELL_FRIDGE');
    const before = (await ctx.one<any>(`SELECT count(*)::int AS n FROM blood_units WHERE bank_id = $1 AND status = 'AVAILABLE' AND component IN ('PRBC','WHOLE_BLOOD')`, [chennaiBank])).n;
    expect(before).toBeGreaterThan(0);
    expect((await bank.post(`/api/blood/bank/storage/${st.id}/readings`).set(H).send({ tempC: 9.1 })).body.alarm).toBe(true);
    const held = (await ctx.one<any>(`SELECT count(*)::int AS n FROM blood_units WHERE bank_id = $1 AND hold_reason LIKE 'Temperature excursion%' AND component IN ('PRBC','WHOLE_BLOOD')`, [chennaiBank])).n;
    expect(held).toBe(before);
    const ex = (await bank.get('/api/blood/bank/storage').set(H)).body.excursions.find((e: any) => e.storage_id === st.id && e.status === 'OPEN');
    expect((await bank.post(`/api/blood/bank/excursions/${ex.id}/resolve`).set(H).send({ decision: 'RELEASE', resolution: 'Still out of range, should be refused' })).status).toBe(409);
    await bank.post(`/api/blood/bank/storage/${st.id}/readings`).set(H).send({ tempC: 4.2 });
    const res = await bank.post(`/api/blood/bank/excursions/${ex.id}/resolve`).set(H).send({ decision: 'RELEASE', resolution: 'Door ajar 10 minutes; core temperature never above 6 °C.' });
    expect(res.status).toBe(200);
    expect(res.body.units).toBe(held);
  });

  it('transfers: request, dispatch with units, receive into the other stock', async () => {
    const kovai = await ctx.login('bank.kovai@demo.in');
    const kovaiId = (await ctx.one<any>(`SELECT org_id FROM users WHERE email = 'bank.kovai@demo.in'`)).org_id;
    const u = await redCells('A+');
    const t = await kovai.post('/api/blood/bank/transfers').set(H).send({ fromBank: chennaiBank, bloodGroup: 'A+', component: 'PRBC', units: 1, reason: 'Shortage before surgery' });
    expect(t.status).toBe(201);
    expect((await kovai.post(`/api/blood/bank/transfers/${t.body.id}/dispatch`).set(H).send({ unitIds: [u.id] })).status).toBe(403);
    expect((await bank.post(`/api/blood/bank/transfers/${t.body.id}/dispatch`).set(H).send({ unitIds: [u.id] })).status).toBe(200);
    expect((await ctx.one<any>(`SELECT status FROM blood_units WHERE id = $1`, [u.id])).status).toBe('IN_TRANSIT');
    expect((await kovai.post(`/api/blood/bank/transfers/${t.body.id}/receive`).set(H).send({ coldChainOk: true, arrivalTempC: 4.5 })).status).toBe(200);
    expect(await ctx.one<any>(`SELECT status, bank_id FROM blood_units WHERE id = $1`, [u.id])).toMatchObject({ status: 'AVAILABLE', bank_id: kovaiId });
  });

  it('lookback: a reactive result recalls earlier stock and asks the hospital to follow up the recipient', async () => {
    const d = await newDonor('O+');
    const first = await redCells('O+');
    // move that unit to the new donor so it is an earlier donation of theirs, then issue it
    const dn1 = await ctx.one<any>(`SELECT donation_id FROM blood_units WHERE id = $1`, [first.id]);
    await ctx.db.query(`UPDATE blood_donations SET donor_id = $2, collected_at = now() - interval '100 days' WHERE id = $1`, [dn1.donation_id, d.id]);
    const stocked = await redCells('O+');
    const dn2 = await ctx.one<any>(`SELECT donation_id FROM blood_units WHERE id = $1`, [stocked.id]);
    await ctx.db.query(`UPDATE blood_donations SET donor_id = $2, collected_at = now() - interval '20 days' WHERE id = $1`, [dn2.donation_id, d.id]);
    const r = await request_({ patientBloodGroup: 'O+', component: 'PRBC', urgency: 'URGENT' });
    await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [first.id], crossmatch: 'COMPATIBLE' });
    await ctx.db.query(`UPDATE blood_donors SET last_whole_blood_at = now() - interval '100 days' WHERE id = $1`, [d.id]);
    const dn3 = await collect(d.id, ['PRBC']);
    expect((await bank.post(`/api/blood/bank/donations/${dn3.id}/screening`).set(H).send({ ...clear, hcv: 'REACTIVE' })).body.status).toBe('DISCARDED');
    expect((await ctx.one<any>(`SELECT status FROM blood_units WHERE id = $1`, [stocked.id])).status).toBe('RECALLED');
    const hosp = (await coord.get('/api/blood/lookbacks').set(H)).body.find((l: any) => l.items.some((i: any) => i.unit_id === first.id));
    expect(hosp).toBeTruthy();
    expect(hosp.markers).toBeNull(); // hospitals never see the marker
    expect(hosp.items.every((i: any) => i.action === 'RECIPIENT_FOLLOW_UP')).toBe(true);
    const mine = (await bank.get('/api/blood/lookbacks').set(H)).body.find((l: any) => l.id === hosp.id);
    expect(mine.markers).toEqual(['hcv']);
    expect((await bank.post(`/api/blood/lookbacks/${hosp.id}/close`).set(H).send({ notes: 'Closing before follow up should fail' })).status).toBe(409);
    expect((await coord.post(`/api/blood/lookbacks/${hosp.id}/items/${first.id}/acknowledge`).set(H).send({ outcome: 'Recipient tested for HCV, non-reactive; repeat at 6 months booked.' })).status).toBe(200);
    expect((await bank.post(`/api/blood/lookbacks/${hosp.id}/close`).set(H).send({ notes: 'All units recalled and recipient followed up.' })).status).toBe(200);
  });

  it('quality control records pass or fail against the specification', async () => {
    const u = await redCells('O+');
    const pass = await bank.post('/api/blood/bank/qc').set(H).send({ unitId: u.id, results: { haematocrit: 60, hbPerUnit: 48 } });
    expect(pass.body.pass).toBe(true);
    const u2 = await redCells('O+');
    const fail = await bank.post('/api/blood/bank/qc').set(H).send({ unitId: u2.id, results: { haematocrit: 78, hbPerUnit: 48 } });
    expect(fail.body.pass).toBe(false);
    expect((await ctx.one<any>(`SELECT discard_reason FROM blood_units WHERE id = $1`, [u2.id])).discard_reason).toBe('Failed quality control');
    const sum = (await bank.get('/api/blood/bank/qc').set(H)).body.summary.find((x: any) => x.component === 'PRBC');
    expect(sum.done).toBeGreaterThanOrEqual(2);
  });

  it('thalassaemia programme: enrol, raise the scheduled request, next visit planned on issue', async () => {
    const p = await coord.post('/api/blood/programme').set(H).send({ patientRef: `THAL-T${++seq}`, condition: 'THALASSAEMIA', bloodGroup: 'O+', intervalDays: 21, unitsPerVisit: 1, nextDueAt: new Date().toISOString().slice(0, 10) });
    expect(p.status).toBe(201);
    const r = await coord.post(`/api/blood/programme/${p.body.id}/request`).set(H).send({ preHb: 8.6 });
    expect(r.status).toBe(201);
    expect(r.body.special_requirements).toEqual(['LEUKOREDUCED']);
    expect((await coord.post(`/api/blood/programme/${p.body.id}/request`).set(H).send({})).status).toBe(409);
    const u = await redCells('O+');
    await ctx.db.query(`UPDATE blood_units SET leukoreduced = true WHERE id = $1`, [u.id]);
    expect((await bank.post(`/api/blood/requests/${r.body.id}/issue`).set(H).send({ unitIds: [u.id], crossmatch: 'COMPATIBLE' })).status).toBe(200);
    const after = await ctx.one<any>(`SELECT next_due_at::text AS due, last_transfusion_at FROM blood_programme_patients WHERE id = $1`, [p.body.id]);
    expect(after.last_transfusion_at).toBeTruthy();
    expect(after.due).toBe((await ctx.one<any>(`SELECT (current_date + 21)::text AS d`)).d);
  });

  it('annual return (JSON and CSV), e-RaktKosh sync and the licence block', async () => {
    const rep = await bank.get('/api/blood/bank/reports/annual').set(H);
    expect(rep.status).toBe(200);
    expect(rep.body.donations.total).toBeGreaterThan(0);
    expect(rep.body.voluntaryPercent).toBeGreaterThan(80);
    const csv = await bank.get('/api/blood/bank/reports/annual?format=csv').set(H);
    expect(csv.headers['content-type']).toMatch(/csv/);
    expect(csv.text).toMatch(/"Donations","voluntary"/);
    const sync = await bank.post('/api/blood/bank/sync').set(H).send({});
    expect(sync.body.ok).toBe(true);
    expect(sync.body.reference).toMatch(/^ERK-TNSBB-/);
    // An expired licence blocks collection and issue
    await ctx.db.query(`UPDATE organizations SET drug_licence_valid_until = current_date - 1 WHERE id = $1`, [chennaiBank]);
    const d = await newDonor('O+');
    const blocked = await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: 'LIC-1', preScreening: pre });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toMatch(/licence/);
    const sotto = await ctx.login('sotto@demo.in');
    expect((await sotto.post(`/api/blood/licences/${chennaiBank}`).set(H).send({ licenceNo: '28C/TN/TNSBB/2027', validUntil: '2029-03-31' })).status).toBe(200);
    expect((await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: 'LIC-2', preScreening: pre })).status).toBe(201);
    expect((await bank.post(`/api/blood/licences/${chennaiBank}`).set(H).send({ licenceNo: 'x-hack', validUntil: '2099-01-01' })).status).toBe(403);
  });

  it('donor reminders go once when a donor becomes eligible again', async () => {
    const { donorReminders } = await import('../src/blood/service.js');
    const d = await newDonor('O+');
    await ctx.db.query(`UPDATE blood_donors SET last_whole_blood_at = now() - interval '95 days', last_reminder_at = NULL WHERE id = $1`, [d.id]);
    expect(await donorReminders()).toBeGreaterThanOrEqual(1);
    expect((await ctx.one<any>(`SELECT last_reminder_at FROM blood_donors WHERE id = $1`, [d.id])).last_reminder_at).toBeTruthy();
    const again = await donorReminders();
    expect(again).toBe(0);
  });

  it('hospitals cannot use blood centre operations', async () => {
    expect((await coord.get('/api/blood/bank/storage').set(H)).status).toBe(403);
    expect((await coord.post('/api/blood/bank/qc').set(H).send({})).status).toBe(403);
    expect((await coord.get('/api/blood/bank/transfers').set(H)).status).toBe(403);
    const citizen = await ctx.citizen('9876543210');
    expect((await citizen.get('/api/blood/lookbacks').set(H)).status).toBe(403);
    expect((await request(ctx.app).get('/api/blood/programme').set(H)).status).toBe(401);
  });
});
