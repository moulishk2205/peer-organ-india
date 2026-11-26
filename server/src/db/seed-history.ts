import { db } from './index.js';
import { config } from '../config.js';
import { nextCode } from '../lib/ids.js';
import { signRecord } from '../lib/crypto.js';
import { DEFAULT_POLICY } from '../allocation/policy.js';
import { estimate } from '../domain/logistics.js';
import { DECLINE_CODES } from '../domain/medical.js';

/**
 * A year of realistic network history so dashboards, analytics and the transparency report
 * look like a state that has been live for twelve months. Entirely fictional.
 * Deterministic (own PRNG) so every fresh install shows the same picture.
 */
let s = 77031;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const pickN = <T,>(a: readonly T[], n: number) => {
  const c = [...a];
  const out: T[] = [];
  while (out.length < n && c.length) out.push(c.splice(Math.floor(rnd() * c.length), 1)[0]);
  return out;
};
const day = 86400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const date = (ms: number) => iso(ms).slice(0, 10);

const HLA_A = ['A1', 'A2', 'A3', 'A11', 'A24', 'A26', 'A33', 'A68'];
const HLA_B = ['B7', 'B8', 'B15', 'B35', 'B40', 'B44', 'B51', 'B52', 'B57'];
const HLA_DR = ['DR1', 'DR3', 'DR4', 'DR7', 'DR11', 'DR13', 'DR15'];
const hla = () => ({ A: pickN(HLA_A, 2), B: pickN(HLA_B, 2), DR: pickN(HLA_DR, 2) });
const BG = ['B+', 'B+', 'B+', 'O+', 'O+', 'O+', 'A+', 'A+', 'AB+', 'O-', 'B-', 'A-'];
const FM = ['Arun', 'Karthik', 'Suresh', 'Vignesh', 'Mohammed', 'Joseph', 'Rajesh', 'Senthil', 'Prakash', 'Imran', 'Harish', 'Bala', 'Gopal', 'Dinesh', 'Ravi', 'Manikandan', 'Saravanan', 'Ashok', 'Yusuf', 'Anand', 'Murali', 'Vijay', 'Kumaresan', 'Thomas'];
const FF = ['Lakshmi', 'Priya', 'Fathima', 'Meena', 'Divya', 'Anitha', 'Mary', 'Kavitha', 'Revathi', 'Sangeetha', 'Nisha', 'Deepa', 'Shalini', 'Ayesha', 'Uma', 'Bhuvana', 'Gayathri', 'Jayanthi', 'Sumathi', 'Selvi', 'Nirmala', 'Banu', 'Grace', 'Malathi'];
const LN = ['Raman', 'Subramanian', 'Krishnan', 'Natarajan', 'Basha', 'Thomas', 'Pillai', 'Murugan', 'Iyer', 'Rahman', 'Selvam', 'Kumar', 'Sundaram', 'Joseph', 'Arumugam', 'Velu', 'Chandran', 'Ganesan', 'Ismail', 'Rajendran', 'Palani', 'Devaraj'];
const name = (sex: string) => `${pick(sex === 'M' ? FM : FF)} ${pick(LN)}`;
const CAUSES = ['Road traffic accident — traumatic brain injury', 'Road traffic accident — traumatic brain injury', 'Road traffic accident — traumatic brain injury', 'Spontaneous intracranial haemorrhage', 'Ischaemic stroke', 'Fall from height — head injury', 'Hypoxic brain injury after cardiac arrest', 'Brain tumour (non-metastatic)'];
const DISTRICTS = ['Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Vellore', 'Salem', 'Tirunelveli', 'Erode', 'Thanjavur', 'Kanchipuram', 'Tiruppur', 'Thoothukudi', 'Dindigul', 'Namakkal', 'Cuddalore', 'Villupuram', 'Karur', 'Nagapattinam', 'Kanyakumari', 'Krishnagiri'];

type Hosp = { id: string; name: string; district: string; lat: number; lng: number; organs: string[]; coord: string; surgeon: string };

export async function seedHistory(base: { H: Record<string, string>; U: Record<string, string>; pw: string; stateOrg: string }) {
  const { H, U, pw } = base;

  // ---------------------------------------------------------------- more hospitals & staff
  const NEW = [
    { code: 'ERD', name: 'Erode Kongu Medical Centre (Demo)', district: 'Erode', lat: 11.341, lng: 77.7172, organs: ['KIDNEY', 'CORNEA'] },
    { code: 'TNJ', name: 'Thanjavur Delta Hospital (Demo)', district: 'Thanjavur', lat: 10.787, lng: 79.1378, organs: ['KIDNEY', 'LIVER', 'CORNEA'] },
    { code: 'TPR', name: 'Tiruppur Textile City Hospital (Demo)', district: 'Tiruppur', lat: 11.1085, lng: 77.3411, organs: ['KIDNEY'] },
    { code: 'KPM', name: 'Kanchi Coastal Institute (Demo)', district: 'Kanchipuram', lat: 12.8342, lng: 79.7036, organs: ['KIDNEY', 'LIVER', 'HEART', 'LUNGS'] },
    { code: 'TUT', name: 'Pearl City Hospital, Thoothukudi (Demo)', district: 'Thoothukudi', lat: 8.7642, lng: 78.1348, organs: ['KIDNEY', 'CORNEA'] },
    { code: 'DGL', name: 'Dindigul Hills Medical College (Demo)', district: 'Dindigul', lat: 10.3624, lng: 77.9695, organs: ['KIDNEY', 'CORNEA'] },
    { code: 'NGL', name: 'Nagercoil Cape Hospital (Demo)', district: 'Kanyakumari', lat: 8.1833, lng: 77.4119, organs: ['KIDNEY', 'LIVER'] },
    { code: 'CHN2', name: 'Marina Heart & Lung Institute (Demo)', district: 'Chennai', lat: 13.0569, lng: 80.2425, organs: ['HEART', 'LUNGS', 'KIDNEY', 'LIVER', 'PANCREAS', 'INTESTINE'] },
  ];
  let hpr = 200;
  const hospitals: Hosp[] = [];
  for (const n of NEW) {
    const org = await db.one<any>(
      `INSERT INTO organizations(type, name, short_code, hfr_id, thota_reg_no, thota_valid_until, district, city, state, lat, lng, address, phone, capabilities, status, approved_at)
       VALUES ('HOSPITAL',$1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,'ACTIVE',now() - interval '300 days') RETURNING id`,
      [n.name, n.code, `IN33100${String(201 + hospitals.length).padStart(5, '0')}`, `TN/THOTA/20${18 + (hospitals.length % 6)}/0${201 + hospitals.length}`, n.code === 'TPR' ? date(Date.now() + 70 * day) : date(Date.now() + (600 + hospitals.length * 90) * day), n.district, config.stateName, n.lat, n.lng, `${n.district}, ${config.stateName}`, `04${String(20 + hospitals.length)}-2${String(400000 + hospitals.length * 1111)}`, JSON.stringify({ transplant_organs: n.organs, retrieval_centre: true, icu_beds: 20 + Math.floor(rnd() * 60), hla_lab: n.organs.length > 2 })],
    );
    const mk = async (email: string, nm: string, roles: string[], des: string, clinical: boolean) =>
      (await db.one<any>(`INSERT INTO users(org_id, kind, name, email, phone, password_hash, roles, designation, hpr_id, hpr_verified) VALUES ($1,'STAFF',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [org.id, nm, email, `91000${String(hpr).padStart(5, '0')}`, pw, roles, des, clinical ? `71-1000-2000-${String(3000 + hpr++)}` : (hpr++, null), clinical])).id as string;
    const code = n.code.toLowerCase();
    const coord = await mk(`coord.${code}@demo.in`, name('F'), ['TRANSPLANT_COORDINATOR', 'HLA_LAB', 'LOGISTICS'], 'Transplant Coordinator', false);
    const surgeon = await mk(`surgeon.${code}@demo.in`, `Dr. ${name('M')}`, ['TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN'], 'Transplant Surgeon & Medical Director', true);
    hospitals.push({ id: org.id, name: n.name, district: n.district, lat: n.lat, lng: n.lng, organs: n.organs, coord, surgeon });
  }
  // include the core demo hospitals in history
  const core = await db.query<any>(`SELECT id, name, district, lat, lng, capabilities FROM organizations WHERE type = 'HOSPITAL' AND status = 'ACTIVE' AND id = ANY($1)`, [Object.values(H)]);
  const coordOf: Record<string, string> = { [H.chennai]: U.chCoord, [H.kovai]: U.kvCoord, [H.madurai]: U.mdCoord, [H.vellore]: U.vlCoord, [H.trichy]: U.trCoord, [H.salem]: U.slCoord };
  const surgOf: Record<string, string> = { [H.chennai]: U.chSurg, [H.kovai]: U.kvSurg, [H.madurai]: U.mdSurg, [H.vellore]: U.vlSurg, [H.trichy]: U.trSurg, [H.salem]: U.slCoord };
  for (const c of core) hospitals.push({ id: c.id, name: c.name, district: c.district, lat: c.lat, lng: c.lng, organs: c.capabilities.transplant_organs, coord: coordOf[c.id], surgeon: surgOf[c.id] });
  const byOrgan = (o: string) => hospitals.filter((h) => h.organs.includes(o));

  // ---------------------------------------------------------------- more waiting-list patients
  const counts: Record<string, number> = { KIDNEY: 150, LIVER: 45, HEART: 18, LUNGS: 12, PANCREAS: 6, INTESTINE: 3, CORNEA: 30 };
  for (const [organ, n] of Object.entries(counts)) {
    const hs = byOrgan(organ);
    for (let i = 0; i < n; i++) {
      const h = pick(hs);
      const sex = rnd() < 0.62 ? 'M' : 'F';
      const age = rnd() < 0.07 ? 5 + Math.floor(rnd() * 12) : 20 + Math.floor(rnd() * 50);
      const listed = 10 + Math.floor(rnd() * 1800);
      const sens = organ === 'KIDNEY' && rnd() < 0.18;
      const urg: any = {};
      if (organ === 'LIVER') { urg.meld = 10 + Math.floor(rnd() * 28); if (rnd() < 0.06) urg.status = 'SUPER_URGENT'; }
      if (organ === 'HEART' || organ === 'LUNGS' || organ === 'INTESTINE') urg.status = pick(['1', '2', '2', '3']);
      const status = rnd() < 0.08 ? 'ON_HOLD' : 'ACTIVE';
      await db.query(
        `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, district, blood_group, hla, unacceptable_antigens, cpra, height_cm, weight_kg, listing_date, dialysis_start, urgency, clinical, consents, status, status_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [
          await nextCode('RC'), h.id, organ, name(sex), sex, date(Date.now() - (age * 365 + Math.floor(rnd() * 300)) * day), rnd() < 0.5 ? h.district : pick(DISTRICTS), pick(BG), JSON.stringify(hla()),
          sens ? [...pickN(HLA_A, 1), ...pickN(HLA_B, 2), ...pickN(HLA_DR, 1)] : [], sens ? 70 + Math.floor(rnd() * 29) : Math.floor(rnd() * 25),
          age < 16 ? 100 + age * 4 : 148 + Math.round(rnd() * 32), age < 16 ? 18 + age * 2.4 : 45 + Math.round(rnd() * 38), date(Date.now() - listed * day),
          organ === 'KIDNEY' ? date(Date.now() - (listed + Math.floor(rnd() * 500)) * day) : null, JSON.stringify(urg),
          JSON.stringify({ diabetes: rnd() < 0.3, prevTransplants: rnd() < 0.06 ? 1 : 0, priorLivingDonor: rnd() < 0.02 }), JSON.stringify({ hcvPositiveDonor: rnd() < 0.15, dataSharing: true }),
          status, status === 'ON_HOLD' ? pick(['Active infection — re-evaluate in 4 weeks', 'Cardiac work-up pending', 'Awaiting updated antibody screen']) : null, h.coord,
        ],
      );
    }
  }

  // ---------------------------------------------------------------- pledges from citizens across the state
  for (let i = 0; i < 220; i++) {
    const sex = rnd() < 0.55 ? 'F' : 'M';
    const nm = name(sex);
    const when = Date.now() - Math.floor(rnd() * 720) * day;
    const u = await db.one<any>(
      `INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district, created_at) VALUES ('CITIZEN',$1,$2,'{CITIZEN}',$3,$4,$5,$6,$3) RETURNING id`,
      [nm, `7${String(100000000 + i * 37171).slice(0, 9)}`, iso(when), date(Date.now() - (18 + Math.floor(rnd() * 50)) * 365 * day), sex, pick(DISTRICTS)],
    );
    const organs = pickN(['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'CORNEA'], 2 + Math.floor(rnd() * 5));
    await db.query(
      `INSERT INTO pledges(user_id, pledge_no, organs, tissues, nominees, care_preferences, signature, created_at, updated_at, status, revoked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10)`,
      [u.id, await nextCode('PL'), organs, rnd() < 0.4 ? pickN(['SKIN', 'HEART_VALVES', 'BONE'], 1 + Math.floor(rnd() * 2)) : [], JSON.stringify([{ name: name(rnd() < 0.5 ? 'M' : 'F'), relationship: pick(['Mother', 'Father', 'Spouse', 'Brother', 'Sister', 'Son', 'Daughter']), phone: `8${String(200000000 + i * 4111).slice(0, 9)}` }]), JSON.stringify(rnd() < 0.5 ? { faith: pick(['Hindu', 'Muslim', 'Christian', 'Sikh', 'Jain']), faithCounsellor: rnd() < 0.5 } : {}), JSON.stringify(signRecord(u.id, nm, 'seed')), iso(when), rnd() < 0.04 ? 'REVOKED' : 'ACTIVE', null],
    );
  }

  // ---------------------------------------------------------------- twelve months of deceased donation
  const allTx: { recipientId: string; at: number; hospitalId: string }[] = [];
  const nCases = 34;
  for (let i = 0; i < nCases; i++) {
    const donorHosp = pick(hospitals);
    const start = Date.now() - (12 + Math.floor((i / nCases) * 350) + Math.floor(rnd() * 8)) * day;
    const age = 16 + Math.floor(rnd() * 52);
    const sex = rnd() < 0.72 ? 'M' : 'F';
    const bg = pick(BG);
    const outcomeRoll = rnd();
    const notCertified = outcomeRoll < 0.08;
    const refused = !notCertified && outcomeRoll < 0.24;
    const stage = notCertified || refused ? 'NOT_PROCEEDING' : 'CLOSED';
    const clamp = start + (20 + rnd() * 10) * 3600_000;
    const consented = refused || notCertified ? [] : pickN(['KIDNEY', 'KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'CORNEA', 'PANCREAS'], 3 + Math.floor(rnd() * 3));
    const uniq = [...new Set(consented)];
    const family = notCertified ? {} : refused
      ? { decision: 'REFUSED', consenterName: name(rnd() < 0.5 ? 'F' : 'M'), relationship: pick(['Wife', 'Husband', 'Mother', 'Father', 'Son']), counsellorName: 'Grief counsellor', refusalReason: pick(['Family wished to keep the body intact for rites', 'Family could not reach consensus', 'Religious concerns — counselling offered']), recordedAt: iso(start + 16 * 3600_000) }
      : { decision: 'GRANTED', consenterName: name(rnd() < 0.5 ? 'F' : 'M'), relationship: pick(['Wife', 'Husband', 'Mother', 'Father', 'Son', 'Daughter', 'Brother']), organsConsented: uniq, tissuesConsented: [], counsellorName: 'Transplant coordinator', recordedAt: iso(start + 15 * 3600_000) };
    const c = await db.one<any>(
      `INSERT INTO donor_cases(case_no, hospital_id, stage, stage_reason, patient_ref, age, sex, blood_group, height_cm, weight_kg, cause_of_death, gcs, is_mlc, police_clearance, hla, virology, labs, comorbidities, family, cross_clamp_at, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,3,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id, case_no`,
      [
        await nextCode('DC'), donorHosp.id, stage, notCertified ? 'Brain-stem death not confirmed on test 1' : refused ? 'Family declined donation' : 'All organs placed', `HX-${10000 + i}`, age, sex, bg,
        sex === 'M' ? 160 + Math.round(rnd() * 22) : 148 + Math.round(rnd() * 18), sex === 'M' ? 55 + Math.round(rnd() * 30) : 45 + Math.round(rnd() * 25), pick(CAUSES), rnd() < 0.65, 'GRANTED',
        JSON.stringify(hla()), JSON.stringify({ hiv: 'NEG', hbsag: 'NEG', hcv: rnd() < 0.04 ? 'POS' : 'NEG', hbcab: 'NEG' }), JSON.stringify({ creatinine: +(0.6 + rnd() * 1.6).toFixed(1), sodium: 135 + Math.floor(rnd() * 12) }),
        JSON.stringify({ diabetes: rnd() < 0.12, hypertension: rnd() < 0.28 }), JSON.stringify(family), stage === 'CLOSED' ? iso(clamp) : null, donorHosp.coord, iso(start), iso(clamp + 2 * day),
      ],
    );
    if (notCertified) continue;
    await db.query(`INSERT INTO brain_death_tests(case_id, test_no, performed_at, board, findings, result) VALUES ($1,1,$2,'{}',$4,'CONFIRMED'),($1,2,$3,'{}',$4,'CONFIRMED')`, [c.id, iso(start + 3 * 3600_000), iso(start + 10 * 3600_000), JSON.stringify({ preconditionsMet: true, apnoeaTestPositive: true })]);
    if (refused) continue;

    const organs: [string, string | null][] = [];
    for (const o of uniq) {
      if (o === 'KIDNEY') organs.push(['KIDNEY', 'LEFT'], ['KIDNEY', 'RIGHT']);
      else organs.push([o, null]);
    }
    for (const [organ, lat] of organs) {
      const discard = rnd() < (organ === 'PANCREAS' ? 0.5 : organ === 'LUNGS' ? 0.25 : 0.1);
      const hs = byOrgan(organ).sort(() => rnd() - 0.5);
      const recipHosp = hs[0] ?? donorHosp;
      const co = await db.one<any>(
        `INSERT INTO case_organs(case_id, organ, laterality, status, discard_reason, non_util_risk, hospital_id, created_at, updated_at, quality) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) RETURNING id`,
        [c.id, organ, lat, discard ? 'DISCARDED' : 'TRANSPLANTED', discard ? pick(['Poor perfusion on back-table inspection', 'Severe steatosis on biopsy', 'No suitable recipient within viability window', 'Anatomical injury during retrieval']) : null, +(discard ? 0.45 + rnd() * 0.45 : 0.04 + rnd() * 0.3).toFixed(3), discard ? null : recipHosp.id, iso(start + 18 * 3600_000), JSON.stringify(discard ? {} : { coldIschaemiaHours: +(1 + rnd() * (organ === 'KIDNEY' ? 14 : organ === 'HEART' ? 3.5 : 7)).toFixed(1) })],
      );
      // allocation run + offers (some declines before acceptance)
      const ranked = Array.from({ length: 3 + Math.floor(rnd() * 6) }, (_, k) => ({ rank: k + 1, registryId: `hist-${k}`, hospitalId: pick(hs).id, total: +(60 - k * 4 - rnd() * 3).toFixed(2), tierLabel: 'Standard', breakdown: {} }));
      const run = await db.one<any>(`INSERT INTO allocation_runs(case_organ_id, policy_version, ranked, excluded, fast_track, created_at) VALUES ($1,1,$2,'[]',$3,$4) RETURNING id`, [co.id, JSON.stringify(ranked), discard && rnd() < 0.6, iso(clamp - 6 * 3600_000)]);
      const declines = discard ? 2 + Math.floor(rnd() * 4) : Math.floor(rnd() * 3);
      let tOffer = clamp - 6 * 3600_000 + 5 * 60_000;
      for (let k = 0; k < declines; k++) {
        const h = pick(hs);
        const r = await db.one<any>(`INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, blood_group, listing_date, status, created_by) VALUES ($1,$2,$3,$4,'M',$5,$6,$7,'ACTIVE',$8) RETURNING id`, [await nextCode('RC'), h.id, organ, name('M'), date(start - (30 + Math.floor(rnd() * 30)) * 365 * day), bg, date(start - 400 * day), h.coord]);
        const resp = (6 + Math.floor(rnd() * 35)) * 60_000;
        const expired = rnd() < 0.15;
        await db.query(
          `INSERT INTO offers(run_id, case_organ_id, recipient_id, hospital_id, rank, wave, status, sent_at, expires_at, responded_at, decline_code) VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10)`,
          [run.id, co.id, r.id, h.id, k + 1, expired ? 'EXPIRED' : 'DECLINED', iso(tOffer), iso(tOffer + 45 * 60_000), expired ? null : iso(tOffer + resp), expired ? null : pick(Object.keys(DECLINE_CODES).filter((x) => x !== 'OTHER'))],
        );
        tOffer += (expired ? 45 : resp / 60_000) * 60_000 + 60_000;
      }
      if (discard) continue;
      // the accepted recipient — transplanted
      const rsex = rnd() < 0.6 ? 'M' : 'F';
      const rec = await db.one<any>(
        `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, district, blood_group, hla, cpra, weight_kg, listing_date, dialysis_start, status, status_reason, created_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'TRANSPLANTED',$14,$15,$16) RETURNING id`,
        [await nextCode('RC'), recipHosp.id, organ, name(rsex), rsex, date(start - (18 + Math.floor(rnd() * 50)) * 365 * day), rnd() < 0.5 ? recipHosp.district : pick(DISTRICTS), bg, JSON.stringify(hla()), Math.floor(rnd() * 40), 50 + Math.round(rnd() * 30), date(start - (200 + Math.floor(rnd() * 1500)) * day), organ === 'KIDNEY' ? date(start - (500 + Math.floor(rnd() * 1500)) * day) : null, `Deceased donor transplant (${c.case_no})`, recipHosp.coord, iso(clamp + 8 * 3600_000)],
      );
      const accResp = (5 + Math.floor(rnd() * 25)) * 60_000;
      await db.query(
        `INSERT INTO offers(run_id, case_organ_id, recipient_id, hospital_id, rank, wave, status, sent_at, expires_at, responded_at, responded_by, crossmatch) VALUES ($1,$2,$3,$4,$5,$5,'ACCEPTED',$6,$7,$8,$9,$10)`,
        [run.id, co.id, rec.id, recipHosp.id, declines + 1, iso(tOffer), iso(tOffer + 45 * 60_000), iso(tOffer + accResp), recipHosp.surgeon, JSON.stringify(organ === 'KIDNEY' || organ === 'PANCREAS' ? { required: true, status: 'NEGATIVE', method: 'FLOW' } : { required: false })],
      );
      await db.query('UPDATE case_organs SET recipient_id = $2 WHERE id = $1', [co.id, rec.id]);
      // transport, custody and follow-up
      const est = estimate(donorHosp, recipHosp);
      const mode = est.best.mode;
      const dep = clamp + 40 * 60_000;
      await db.query(
        `INSERT INTO transports(case_organ_id, mode, from_org, to_org, distance_km, eta_minutes, status, green_corridor, police_unit, vehicle, departed_at, arrived_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,'ARRIVED',$7,$8,$9,$10,$11,$12)`,
        [co.id, mode, donorHosp.id, recipHosp.id, est.best.distanceKm, est.best.etaMinutes, mode === 'GREEN_CORRIDOR' || (mode === 'ROAD' && est.best.distanceKm > 20) ? 'CONFIRMED' : 'NOT_REQUESTED', mode === 'AIR' ? null : `TN Police unit ${10 + Math.floor(rnd() * 80)}`, mode === 'AIR' ? 'Air ambulance' : `Ambulance TN-${String(10 + Math.floor(rnd() * 80))}-AB-${1000 + Math.floor(rnd() * 8999)}`, iso(dep), iso(dep + est.best.etaMinutes * 60_000), iso(clamp)],
      );
      const pkg = await db.one<any>(`INSERT INTO packages(case_organ_id, label_code, status, holder, sealed_at) VALUES ($1,$2,'OPENED',$3,$4) RETURNING id`, [co.id, `PO-HX${i}${organ.slice(0, 2)}${lat ? lat[0] : ''}-${Math.floor(rnd() * 99999)}`, recipHosp.name, iso(clamp + 20 * 60_000)]);
      await db.query(
        `INSERT INTO custody_events(package_id, event, from_party, to_party, temp_c, seal_intact, ts) VALUES ($1,'SEALED',NULL,$2,4.1,true,$3),($1,'HANDOFF',$2,$4,4.3,true,$5),($1,'RECEIVED',$4,$6,4.6,true,$7),($1,'OPENED',$6,$6,4.8,true,$8)`,
        [pkg.id, donorHosp.name, iso(clamp + 20 * 60_000), mode === 'AIR' ? 'Air ambulance crew' : 'Ambulance crew', iso(dep), recipHosp.name, iso(dep + est.best.etaMinutes * 60_000), iso(dep + est.best.etaMinutes * 60_000 + 25 * 60_000)],
      );
      const txAt = clamp + 8 * 3600_000;
      allTx.push({ recipientId: rec.id, at: txAt, hospitalId: recipHosp.id });
      for (const d of [7, 30, 90, 180, 365]) {
        if (txAt + d * day > Date.now()) break;
        const failed = d >= 90 && rnd() < 0.05;
        await db.query(`INSERT INTO outcomes(case_organ_id, recipient_id, followup_day, graft_functioning, patient_alive, creatinine, recorded_by, recorded_at) VALUES ($1,$2,$3,$4,true,$5,$6,$7)`, [co.id, rec.id, d, !failed, organ === 'KIDNEY' ? +(0.9 + rnd() * 0.9).toFixed(1) : null, recipHosp.surgeon, iso(txAt + d * day)]);
        if (failed) break;
      }
      if (rnd() < 0.25) {
        await db.query(`INSERT INTO letters(recipient_id, case_id, body, status, moderated_by, moderated_at, created_at) VALUES ($1,$2,$3,'APPROVED',$4,$5,$5)`, [rec.id, c.id, pick(['Thank you for the gift of life. I promise to live it fully.', 'Your family’s courage gave me back my health. I think of you every day.', 'I can work and play with my children again. Words are not enough — thank you.']), donorHosp.coord, iso(txAt + 60 * day)]);
      }
    }
  }

  // ---------------------------------------------------------------- living donation history
  const REL = [['MOTHER', 'NEAR_RELATIVE', 'F'], ['FATHER', 'NEAR_RELATIVE', 'M'], ['WIFE', 'SPOUSE', 'F'], ['HUSBAND', 'SPOUSE', 'M'], ['SISTER', 'NEAR_RELATIVE', 'F'], ['BROTHER', 'NEAR_RELATIVE', 'M'], ['DAUGHTER', 'NEAR_RELATIVE', 'F']] as const;
  for (let i = 0; i < 26; i++) {
    const h = pick(byOrgan('KIDNEY'));
    const [rel, cat, dsex] = pick(REL);
    const roll = rnd();
    const status = roll < 0.55 ? 'TRANSPLANTED' : roll < 0.7 ? 'APPROVED' : roll < 0.82 ? 'COMMITTEE_SCHEDULED' : roll < 0.94 ? 'DOCS_PENDING' : 'REJECTED';
    const when = Date.now() - (5 + Math.floor(rnd() * 340)) * day;
    const bg = pick(BG);
    const r = await db.one<any>(
      `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, district, blood_group, hla, listing_date, dialysis_start, status, status_reason, created_by) VALUES ($1,$2,'KIDNEY',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [await nextCode('RC'), h.id, name(dsex === 'F' ? 'M' : 'F'), dsex === 'F' ? 'M' : 'F', date(when - (25 + Math.floor(rnd() * 40)) * 365 * day), h.district, bg, JSON.stringify(hla()), date(when - 120 * day), date(when - 400 * day), status === 'TRANSPLANTED' ? 'TRANSPLANTED' : 'ACTIVE', status === 'TRANSPLANTED' ? 'Living donor transplant' : null, h.coord],
    );
    const lp = await db.one<any>(
      `INSERT INTO living_pairs(pair_no, hospital_id, recipient_id, donor_name, donor_dob, donor_sex, donor_blood_group, donor_hla, relationship, relation_category, status, compatibility, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'{"abo":true,"compatible":true}',$12,$13,$13) RETURNING id`,
      [await nextCode('LP'), h.id, r.id, name(dsex), date(when - (24 + Math.floor(rnd() * 35)) * 365 * day), dsex, rnd() < 0.7 ? bg : 'O+', JSON.stringify(hla()), rel, cat, status, h.coord, iso(when)],
    );
    if (status !== 'DOCS_PENDING') {
      const decided = status === 'COMMITTEE_SCHEDULED' ? null : status === 'REJECTED' ? 'REJECTED' : 'APPROVED';
      await db.query(
        `INSERT INTO committee_hearings(pair_id, scheduled_at, venue, members, decision, decision_notes, decided_by, decided_at) VALUES ($1,$2,'SOTTO Hall, Chennai',$3,$4,$5,$6,$7)`,
        [lp.id, status === 'COMMITTEE_SCHEDULED' ? iso(Date.now() + (2 + Math.floor(rnd() * 10)) * day) : iso(when + 20 * day), [U.c1, U.c2, U.c3], decided, decided === 'REJECTED' ? 'Relationship could not be established; inconsistencies in documents.' : decided ? 'Relationship verified; voluntary donation; no financial consideration.' : null, decided ? U.c2 : null, decided ? iso(when + 20 * day) : null],
      );
    }
    if (status === 'TRANSPLANTED') {
      for (const d of [7, 30, 90, 180]) if (when + 30 * day + d * day < Date.now()) await db.query(`INSERT INTO outcomes(living_pair_id, recipient_id, followup_day, graft_functioning, patient_alive, creatinine, recorded_by, recorded_at) VALUES ($1,$2,$3,true,true,$4,$5,$6)`, [lp.id, r.id, d, +(0.9 + rnd() * 0.6).toFixed(1), h.surgeon, iso(when + 30 * day + d * day)]);
    }
  }

  // A second policy version in history (shows versioning on the Policy screen)
  await db.query(`UPDATE policies SET created_at = now() - interval '330 days', activated_at = now() - interval '330 days' WHERE version = 1`);
  void DEFAULT_POLICY;
  return { hospitals: hospitals.length, transplants: allTx.length };
}
