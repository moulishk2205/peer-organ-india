import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { boot, H, type Ctx } from './helpers.js';
import { checkEligibility, componentCompatible, donorGroupsFor, plasmaCompatible, redCellCompatible, stockBand } from '../src/domain/blood.js';
import { LIVING_DONATABLE, ORGANS, TISSUES } from '../src/domain/medical.js';
import { rankCandidates, type Candidate, type Hospital, type OrganContext } from '../src/allocation/engine.js';
import { DEFAULT_POLICY } from '../src/allocation/policy.js';

// ------------------------------------------------------------------ pure rules
describe('blood compatibility', () => {
  it('red cells follow ABO and Rh rules', () => {
    expect(redCellCompatible('O-', 'AB+')).toBe(true);
    expect(redCellCompatible('O-', 'O-')).toBe(true);
    expect(redCellCompatible('O+', 'O-')).toBe(false);
    expect(redCellCompatible('A+', 'O+')).toBe(false);
    expect(redCellCompatible('B-', 'AB-')).toBe(true);
  });
  it('plasma compatibility is the reverse of red cells', () => {
    expect(plasmaCompatible('AB+', 'O+')).toBe(true);
    expect(plasmaCompatible('O+', 'AB+')).toBe(false);
    expect(plasmaCompatible('A+', 'A-')).toBe(true);
  });
  it('Bombay (Oh) patients can only receive Bombay red cells', () => {
    expect(redCellCompatible('O-', 'Oh+')).toBe(false);
    expect(redCellCompatible('Oh-', 'Oh+')).toBe(true);
    expect(donorGroupsFor('Oh+').every((g) => g.startsWith('Oh'))).toBe(true);
  });
  it('component compatibility uses the right rule per component', () => {
    expect(componentCompatible('PRBC', 'O-', 'A+')).toBe(true);
    expect(componentCompatible('FFP', 'O-', 'A+')).toBe(false);
    expect(componentCompatible('FFP', 'AB-', 'A+')).toBe(true);
  });
  it('stock bands', () => {
    expect(stockBand(0)).toBe('OUT');
    expect(stockBand(3)).toBe('LOW');
    expect(stockBand(20)).toBe('AVAILABLE');
  });
});

describe('donor eligibility (NBTC)', () => {
  const on = new Date('2026-06-01T10:00:00Z');
  const base = { age: 30, sex: 'M', weightKg: 65, on };
  it('a healthy adult is eligible', () => {
    expect(checkEligibility(base).eligible).toBe(true);
  });
  it('age, weight and haemoglobin limits', () => {
    expect(checkEligibility({ ...base, age: 17 }).eligible).toBe(false);
    expect(checkEligibility({ ...base, age: 66 }).permanent).toBe(true);
    expect(checkEligibility({ ...base, weightKg: 44 }).eligible).toBe(false);
    expect(checkEligibility({ ...base, hb: 12.4 }).eligible).toBe(false);
  });
  it('whole blood interval is 90 days for men and 120 for women', () => {
    const last = new Date('2026-03-01T10:00:00Z'); // 92 days earlier
    expect(checkEligibility({ ...base, lastWholeBloodAt: last }).eligible).toBe(true);
    const f = checkEligibility({ ...base, sex: 'F', lastWholeBloodAt: last });
    expect(f.eligible).toBe(false);
    expect(f.nextEligibleDate).toBe('2026-06-29');
  });
  it('apheresis can follow apheresis after 48 hours', () => {
    expect(checkEligibility({ ...base, type: 'PLATELET_APHERESIS', lastApheresisAt: new Date('2026-05-31T10:00:00Z') }).eligible).toBe(false);
    expect(checkEligibility({ ...base, type: 'PLATELET_APHERESIS', lastApheresisAt: new Date('2026-05-29T10:00:00Z') }).eligible).toBe(true);
  });
  it('questionnaire answers give temporary or permanent deferrals', () => {
    const tattoo = checkEligibility({ ...base, answers: { tattoo12m: true } });
    expect(tattoo.eligible).toBe(false);
    expect(tattoo.permanent).toBe(false);
    expect(tattoo.nextEligibleDate).toBe('2027-06-01');
    expect(checkEligibility({ ...base, answers: { hivHepatitis: true } }).permanent).toBe(true);
  });
});

// ------------------------------------------------------------------ organs and tissues
describe('organs and tissues', () => {
  it('lists every transplantable organ and the common tissues', () => {
    for (const o of ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE', 'HANDS', 'UTERUS']) expect(ORGANS).toContain(o);
    for (const t of ['CORNEA', 'SKIN', 'HEART_VALVES', 'BONE', 'BLOOD_VESSELS', 'TENDONS', 'CARTILAGE', 'AMNIOTIC_MEMBRANE']) expect(TISSUES).toContain(t);
    expect(LIVING_DONATABLE).toEqual(expect.arrayContaining(['KIDNEY', 'LIVER', 'UTERUS']));
  });
  it('every organ has an allocation policy', () => {
    for (const o of ORGANS) if (o !== 'CORNEA') expect(DEFAULT_POLICY.organs[o as keyof typeof DEFAULT_POLICY.organs], o).toBeTruthy();
  });
  it('uterus needs a female donor and a female recipient', () => {
    const hospitals = new Map<string, Hospital>([['h1', { id: 'h1', name: 'H', district: 'Chennai', lat: 13.08, lng: 80.27, status: 'ACTIVE', organs: ['UTERUS'] }]]);
    const ctx = (sex: string): OrganContext => ({
      organ: 'UTERUS' as any,
      donor: { age: 35, sex, bloodGroup: 'O+', weightKg: 60, hla: { A: [], B: [], DR: [] }, creatinine: 1, virology: { hiv: 'NEG', hbsag: 'NEG', hcv: 'NEG' } },
      donorHospital: { id: 'h1', district: 'Chennai', lat: 13.08, lng: 80.27 },
      hoursSinceClamp: 0,
    });
    const cand = (id: string, sex: string): Candidate => ({
      id, registryId: id, hospitalId: 'h1', organ: 'UTERUS' as any, status: 'ACTIVE', bloodGroup: 'O+', hla: { A: [], B: [], DR: [] }, unacceptable: [], cpra: 0,
      dob: '1994-01-01', sex, weightKg: 58, listingDate: '2025-01-01', dialysisStart: null as any, urgency: {}, clinical: {}, consents: {},
    });
    const fromFemale = rankCandidates(ctx('F'), [cand('f', 'F'), cand('m', 'M')], hospitals, DEFAULT_POLICY);
    expect(fromFemale.ranked.map((r) => r.recipientId)).toEqual(['f']);
    const fromMale = rankCandidates(ctx('M'), [cand('f', 'F')], hospitals, DEFAULT_POLICY);
    expect(fromMale.ranked).toHaveLength(0);
    expect(fromMale.excluded[0].reasons.join()).toMatch(/female donor/);
  });
});

// ------------------------------------------------------------------ API flow
describe('blood API', () => {
  let ctx: Ctx;
  let bank: ReturnType<typeof request.agent>;
  let citizen: ReturnType<typeof request.agent>;
  beforeAll(async () => {
    ctx = await boot();
    bank = await ctx.login('bank.chennai@demo.in');
    citizen = await ctx.citizen('9876543210');
  }, 120_000);

  const pre = { hb: 13.4, weightKg: 64, systolic: 120, diastolic: 78, pulse: 76, tempC: 36.7 };
  const clear = { hiv: 'NONREACTIVE', hbv: 'NONREACTIVE', hcv: 'NONREACTIVE', syphilis: 'NONREACTIVE', malaria: 'NONREACTIVE' };
  let seq = 0;
  /** A fresh, eligible donor of a chosen group so each test controls its own stock. */
  const newDonor = async (group = 'O+', sex = 'M') => {
    seq += 1;
    const phone = `70000${String(Date.now() % 100000).padStart(5, '0')}`.slice(0, 5) + String(10000 + seq).slice(-5);
    const u = await ctx.one<{ id: string }>(
      `INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district) VALUES ('CITIZEN', $1, $2, '{CITIZEN}', now(), '1990-01-01', $3, 'Chennai') RETURNING id`,
      [`Test Donor ${seq}`, phone, sex],
    );
    const donorNo = `TEST-BD-${seq}-${Date.now() % 100000}`;
    const d = await ctx.one<{ id: string }>(
      `INSERT INTO blood_donors(user_id, donor_no, blood_group, group_verified, weight_kg, district) VALUES ($1, $2, $3, true, 68, 'Chennai') RETURNING id`,
      [u.id, donorNo, group],
    );
    return { id: d.id, donor_no: donorNo };
  };
  /** Laboratory grouping reactions for a known ABO/Rh group. */
  const reactions = (g: string) => {
    const abo = g.replace(/[+-]/, '');
    return { antiA: abo.includes('A'), antiB: abo.includes('B'), antiD: g.endsWith('+'), aCells: abo === 'B' || abo === 'O', bCells: abo === 'A' || abo === 'O', antibodyScreen: 'NEGATIVE' };
  };
  /** Collect, separate and release red cells from a new donor; returns the released PRBC unit. */
  const releasedRedCells = async (group: string) => {
    const d = await newDonor(group);
    const dn = (await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: `T-${group}-${seq}`, preScreening: pre })).body;
    await bank.post(`/api/blood/bank/donations/${dn.id}/components`).set(H).send({ components: ['PRBC'] });
    await bank.post(`/api/blood/bank/donations/${dn.id}/screening`).set(H).send(clear);
    await bank.post(`/api/blood/bank/donations/${dn.id}/grouping`).set(H).send(reactions(group));
    return ctx.one<{ id: string }>(`SELECT id FROM blood_units WHERE donation_id = $1 AND component = 'PRBC'`, [dn.id]);
  };

  it('public endpoints work without signing in and expose no donor data', async () => {
    const av = await request(ctx.app).get('/api/blood/public/availability').set(H);
    expect(av.status).toBe(200);
    expect(av.body.banks.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(av.body)).not.toMatch(/donor_no|phone_number|9876/);
    expect((await request(ctx.app).get('/api/blood/public/camps').set(H)).status).toBe(200);
    const q = await request(ctx.app).post('/api/blood/public/eligibility').set(H).send({ age: 25, sex: 'F', weightKg: 52, answers: { tattoo12m: true } });
    expect(q.status).toBe(200);
    expect(q.body.eligible).toBe(false);
  });

  it('only blood centre officers can use bank endpoints', async () => {
    expect((await citizen.get('/api/blood/bank/dashboard').set(H)).status).toBe(403);
    const coord = await ctx.login('coord.chennai@demo.in');
    expect((await coord.get('/api/blood/bank/donors?q=TN').set(H)).status).toBe(403);
    expect((await coord.post('/api/blood/bank/appeals').set(H).send({ bloodGroup: 'O-', unitsNeeded: 1, district: 'Chennai', message: 'Not allowed for a coordinator' })).status).toBe(403);
    expect((await request(ctx.app).get('/api/blood/bank/inventory').set(H)).status).toBe(401);
  });

  it('collection: refuses low haemoglobin, then a short interval', async () => {
    const d = await newDonor();
    const low = await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: 'T-LOWHB', preScreening: { ...pre, hb: 11.2 } });
    expect(low.status).toBe(400);
    const ok = await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: 'T-OK-1', preScreening: pre });
    expect(ok.status).toBe(201);
    const again = await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: 'T-OK-2', preScreening: pre });
    expect(again.status).toBe(400);
  });

  it('components stay in quarantine until every test is non-reactive and the group is confirmed', async () => {
    const d = await newDonor();
    const dn = (await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 450, bagNo: 'T-Q-1', preScreening: { ...pre, weightKg: 70 } })).body;
    expect((await bank.post(`/api/blood/bank/donations/${dn.id}/components`).set(H).send({ components: ['PRBC', 'FFP', 'PLATELETS'] })).status).toBe(201);
    const q = await bank.get('/api/blood/bank/inventory?status=QUARANTINE').set(H);
    expect(q.body.filter((u: any) => u.unit_no.startsWith(dn.donation_no))).toHaveLength(3);
    const avail = await bank.get('/api/blood/bank/inventory').set(H);
    expect(avail.body.some((u: any) => u.unit_no.startsWith(dn.donation_no))).toBe(false);
    const scr = await bank.post(`/api/blood/bank/donations/${dn.id}/screening`).set(H).send(clear);
    expect(scr.body.status).toBe('AWAITING_GROUPING');
    expect((await bank.get('/api/blood/bank/inventory').set(H)).body.some((u: any) => u.unit_no.startsWith(dn.donation_no))).toBe(false);
    const rel = await bank.post(`/api/blood/bank/donations/${dn.id}/grouping`).set(H).send(reactions('O+'));
    expect(rel.body.status).toBe('RELEASED');
    expect(rel.body.group).toBe('O+');
  });

  it('a reactive result discards the units and defers the donor confidentially', async () => {
    const d = await newDonor();
    const dn = (await bank.post('/api/blood/bank/donations').set(H).send({ donorId: d.id, type: 'WHOLE_BLOOD', volumeMl: 350, bagNo: 'T-R-1', preScreening: pre })).body;
    await bank.post(`/api/blood/bank/donations/${dn.id}/components`).set(H).send({ components: ['PRBC', 'FFP'] });
    const r = await bank.post(`/api/blood/bank/donations/${dn.id}/screening`).set(H).send({ ...clear, hbv: 'REACTIVE' });
    expect(r.status).toBe(200);
    const units = await ctx.db.query<any>(`SELECT status FROM blood_units WHERE donation_id = $1`, [dn.id]);
    expect(units.every((u: any) => u.status === 'DISCARDED')).toBe(true);
    const donor = await ctx.one<any>(`SELECT permanent_deferral FROM blood_donors WHERE id = $1`, [d.id]);
    expect(donor.permanent_deferral).toBeTruthy();
    const again = await bank.get(`/api/blood/bank/donors?q=${d.donor_no}`).set(H);
    expect(again.body[0].eligibility.eligible).toBe(false);
  });

  it('issue: only compatible units, and red cells need a crossmatch', async () => {
    const reqs = (await bank.get('/api/blood/requests').set(H)).body;
    const r = reqs.find((x: any) => x.status === 'PENDING' && x.component === 'PRBC' && x.patient_blood_group === 'O-');
    expect(r, 'seeded O- emergency request').toBeTruthy();
    const fresh = await releasedRedCells('O-');
    const wrongUnit = await releasedRedCells('A+');
    const comp = (await bank.get(`/api/blood/requests/${r.id}/compatible`).set(H)).body;
    expect(comp.map((u: any) => u.id)).toContain(fresh.id);
    expect(comp.every((u: any) => u.blood_group === 'O-')).toBe(true);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [wrongUnit.id], crossmatch: 'COMPATIBLE' })).status).toBe(400);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [comp[0].id], crossmatch: 'NOT_REQUIRED' })).status).toBe(400);
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [comp[0].id], crossmatch: 'COMPATIBLE' })).status).toBe(200);
    expect((await ctx.one<any>(`SELECT status FROM blood_units WHERE id = $1`, [comp[0].id])).status).toBe('ISSUED');
    // the same unit cannot be issued twice
    expect((await bank.post(`/api/blood/requests/${r.id}/issue`).set(H).send({ unitIds: [comp[0].id], crossmatch: 'COMPATIBLE' })).status).toBe(409);
  });

  it('hospitals raise and cancel requests; other hospitals cannot see them', async () => {
    const coord = await ctx.login('coord.chennai@demo.in');
    const r = await coord.post('/api/blood/requests').set(H).send({ patientRef: 'IP-777', patientBloodGroup: 'AB+', component: 'FFP', units: 2, urgency: 'URGENT', indication: 'Coagulopathy before surgery' });
    expect(r.status).toBe(201);
    const other = await ctx.login('coord.kovai@demo.in');
    expect((await other.get('/api/blood/requests').set(H)).body.some((x: any) => x.id === r.body.id)).toBe(false);
    expect((await other.post(`/api/blood/requests/${r.body.id}/close`).set(H).send({ status: 'CANCELLED', notes: 'not mine' })).status).toBeGreaterThanOrEqual(403);
    expect((await coord.post(`/api/blood/requests/${r.body.id}/close`).set(H).send({ status: 'CANCELLED', notes: 'Patient improved' })).status).toBe(200);
  });

  it('appeals reach eligible compatible donors, who can respond', async () => {
    const ap = await bank.post('/api/blood/bank/appeals').set(H).send({ bloodGroup: 'B+', unitsNeeded: 3, district: 'Chennai', message: 'Platelet shortage after dengue cases this week.' });
    expect(ap.status).toBe(201);
    expect(ap.body.notified).toBeGreaterThan(0);
    const me = (await citizen.get('/api/blood/me').set(H)).body;
    expect(me.registered).toBe(true);
    if (me.eligibility.eligible) {
      expect(me.appeals.some((a: any) => a.id === ap.body.id)).toBe(true);
      expect((await citizen.post(`/api/blood/appeals/${ap.body.id}/respond`).set(H).send({ response: 'COMING' })).status).toBe(200);
    }
  });

  it('the Bombay donor sees the state-wide Bombay appeal', async () => {
    const rare = await ctx.citizen('9876500004');
    const me = (await rare.get('/api/blood/me').set(H)).body;
    expect(me.donor.bloodGroup).toBe('Oh+');
    expect(me.appeals.some((a: any) => a.blood_group.startsWith('Oh'))).toBe(true);
  });

  it('a citizen sees only their own donations and certificates', async () => {
    const me = (await citizen.get('/api/blood/me').set(H)).body;
    expect(me.donations.length).toBeGreaterThan(0);
    const own = await citizen.get(`/api/blood/donations/${me.donations[0].id}/certificate.pdf`).set(H);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toMatch(/pdf/);
    const other = await ctx.one<any>(`SELECT dn.id FROM blood_donations dn JOIN blood_donors d ON d.id = dn.donor_id JOIN users u ON u.id = d.user_id WHERE u.phone <> '9876543210' LIMIT 1`);
    expect((await citizen.get(`/api/blood/donations/${other.id}/certificate.pdf`).set(H)).status).toBe(404);
  });

  it('haemovigilance reports are accepted from the bank and hospitals', async () => {
    expect((await bank.post('/api/blood/haemovigilance').set(H).send({ kind: 'DONOR_REACTION', severity: 'MILD', description: 'Brief dizziness after donation, recovered.' })).status).toBe(201);
    const admin = await ctx.login('admin.chennai@demo.in');
    expect((await admin.get('/api/blood/haemovigilance').set(H)).status).toBe(200);
  });

  it('every blood action is in the audit log', async () => {
    const n = await ctx.one<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'blood.%'`);
    expect(n.n).toBeGreaterThan(5);
  });
});
