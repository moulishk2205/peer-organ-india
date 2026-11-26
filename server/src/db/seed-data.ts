import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db } from './index.js';
import { config } from '../config.js';
import { hashPassword, peppered, signRecord } from '../lib/crypto.js';
import { nextCode } from '../lib/ids.js';
import { audit, SYSTEM_ACTOR } from '../audit/audit.js';
import { DEFAULT_POLICY } from '../allocation/policy.js';
import { verhoeffCheckDigit } from '../integrations/index.js';
import { seedHistory } from './seed-history.js';
import { seedBlood } from './seed-blood.js';
import { seedBloodOps } from './seed-blood-ops.js';
import { form10Pdf, form8Pdf } from './demo-forms.js';
import { seedEsign } from './seed-esign.js';

/**
 * Demonstration data for a fresh install: a state authority, six hospitals across the state,
 * staff for every role, ~70 waiting-list patients, live and historical donor cases, living
 * donor pairs (including an exchange pool), and two citizens. All names are fictional.
 * Never runs in production unless SEED_DEMO=true.
 */
export const DEMO_PASSWORD = 'Demo@Organ2026';

let seed = 20260601;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
const pickN = <T,>(a: readonly T[], n: number) => {
  const c = [...a];
  const out: T[] = [];
  while (out.length < n && c.length) out.push(c.splice(Math.floor(rand() * c.length), 1)[0]);
  return out;
};
const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const HLA_A = ['A1', 'A2', 'A3', 'A11', 'A24', 'A26', 'A33', 'A68'];
const HLA_B = ['B7', 'B8', 'B15', 'B35', 'B40', 'B44', 'B51', 'B52', 'B57'];
const HLA_DR = ['DR1', 'DR3', 'DR4', 'DR7', 'DR11', 'DR13', 'DR15'];
const hla = () => ({ A: pickN(HLA_A, 2), B: pickN(HLA_B, 2), DR: pickN(HLA_DR, 2) });
// Indian blood-group distribution (approx.): B+ 32%, O+ 32%, A+ 22%, AB+ 8%, negatives ~6%
const BG = ['B+', 'B+', 'B+', 'O+', 'O+', 'O+', 'A+', 'A+', 'AB+', 'O-', 'B-', 'A-'];
const FIRST_M = ['Arun', 'Karthik', 'Suresh', 'Vignesh', 'Mohammed', 'Joseph', 'Rajesh', 'Senthil', 'Prakash', 'Imran', 'Harish', 'Bala', 'Gopal', 'Dinesh', 'Ravi'];
const FIRST_F = ['Lakshmi', 'Priya', 'Fathima', 'Meena', 'Divya', 'Anitha', 'Mary', 'Kavitha', 'Revathi', 'Sangeetha', 'Nisha', 'Deepa', 'Shalini', 'Ayesha', 'Uma'];
const LAST = ['Raman', 'Subramanian', 'Krishnan', 'Natarajan', 'Basha', 'Thomas', 'Pillai', 'Murugan', 'Iyer', 'Rahman', 'Selvam', 'Kumar', 'Sundaram', 'Joseph', 'Arumugam'];
const DISTRICTS = ['Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Vellore', 'Salem', 'Tirunelveli', 'Erode', 'Thanjavur', 'Kanchipuram'];

function aadhaar(base: string) {
  return base + verhoeffCheckDigit(base);
}

const MINIMAL_PDF = (title: string) =>
  Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${title.length + 40}>>stream\nBT /F1 18 Tf 60 760 Td (${title}) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`,
  );

async function demoDoc(entityType: string, entityId: string, docType: string, title: string, uploader: string, verifier: string | null, org: string, content?: Buffer) {
  const buf = content ?? MINIMAL_PDF(`DEMO - ${title}`);
  const key = crypto.randomUUID();
  fs.writeFileSync(path.join(config.storageDir, key), buf);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  await db.query(
    `INSERT INTO documents(entity_type, entity_id, doc_type, filename, mime, size_bytes, sha256, storage_key, status, signature, uploaded_by, uploaded_org, verified_by, verified_at)
     VALUES ($1,$2,$3,$4,'application/pdf',$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [entityType, entityId, docType, `${docType.toLowerCase()}.pdf`, buf.length, sha, key, verifier ? 'VERIFIED' : 'UPLOADED', verifier ? JSON.stringify(signRecord(verifier, 'Demo verifier', sha)) : null, uploader, org, verifier, verifier ? new Date().toISOString() : null],
  );
}

export async function seedIfEmpty() {
  const n = await db.one<{ n: number }>('SELECT count(*)::int AS n FROM organizations');
  if ((n?.n ?? 0) > 0) return false;
  console.log('[seed] empty database — loading demonstration data…');
  const pw = await hashPassword(DEMO_PASSWORD);

  await db.query(`INSERT INTO policies(version, config, notes, active, activated_at) VALUES (1, $1, 'Initial state allocation policy (NOTTO-aligned defaults)', true, now())`, [JSON.stringify(DEFAULT_POLICY)]);

  const org = async (o: any) =>
    (
      await db.one<any>(
        `INSERT INTO organizations(type, name, short_code, hfr_id, thota_reg_no, thota_valid_until, district, city, state, lat, lng, address, phone, email, capabilities, status, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, CASE WHEN $16 = 'ACTIVE' THEN now() END) RETURNING id`,
        [o.type, o.name, o.code, o.hfr ?? null, o.thota ?? null, o.valid ?? null, o.district, o.city, config.stateName, o.lat, o.lng, o.address ?? `${o.city}, ${config.stateName}`, o.phone ?? '044-2000000', o.email ?? null, JSON.stringify(o.cap ?? {}), o.status ?? 'ACTIVE'],
      )
    ).id as string;

  const STATE = await org({ type: 'STATE_AUTHORITY', name: `State Organ & Tissue Transplant Organisation — ${config.stateName} (Demo)`, code: 'SOTTO', district: 'Chennai', city: 'Chennai', lat: 13.0604, lng: 80.2496 });
  const all = ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE', 'CORNEA'];
  const H = {
    chennai: await org({ type: 'HOSPITAL', name: 'Chennai Central Multispeciality Hospital (Demo)', code: 'CCMH', hfr: 'IN3310000101', thota: 'TN/THOTA/2019/0101', valid: '2029-03-31', district: 'Chennai', city: 'Chennai', lat: 13.0827, lng: 80.2707, cap: { transplant_organs: all, retrieval_centre: true, icu_beds: 120, hla_lab: true, helipad: true } }),
    kovai: await org({ type: 'HOSPITAL', name: 'Kovai Medical Institute (Demo)', code: 'KMI', hfr: 'IN3310000102', thota: 'TN/THOTA/2018/0102', valid: '2028-06-30', district: 'Coimbatore', city: 'Coimbatore', lat: 11.0168, lng: 76.9558, cap: { transplant_organs: ['KIDNEY', 'LIVER', 'HEART', 'CORNEA'], retrieval_centre: true, icu_beds: 80, hla_lab: true } }),
    madurai: await org({ type: 'HOSPITAL', name: 'Madurai Transplant Centre (Demo)', code: 'MTC', hfr: 'IN3310000103', thota: 'TN/THOTA/2020/0103', valid: '2030-01-31', district: 'Madurai', city: 'Madurai', lat: 9.9252, lng: 78.1198, cap: { transplant_organs: ['KIDNEY', 'LIVER', 'CORNEA'], retrieval_centre: true, icu_beds: 60 } }),
    vellore: await org({ type: 'HOSPITAL', name: 'Vellore Fort Medical College Hospital (Demo)', code: 'VFMC', hfr: 'IN3310000104', thota: 'TN/THOTA/2017/0104', valid: '2027-12-31', district: 'Vellore', city: 'Vellore', lat: 12.9165, lng: 79.1325, cap: { transplant_organs: ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS'], retrieval_centre: true, icu_beds: 140, hla_lab: true } }),
    trichy: await org({ type: 'HOSPITAL', name: 'Rockfort General Hospital (Demo)', code: 'RGH', hfr: 'IN3310000105', thota: 'TN/THOTA/2021/0105', valid: '2031-05-31', district: 'Tiruchirappalli', city: 'Tiruchirappalli', lat: 10.7905, lng: 78.7047, cap: { transplant_organs: ['KIDNEY', 'CORNEA'], retrieval_centre: true, icu_beds: 40 } }),
    salem: await org({ type: 'HOSPITAL', name: 'Salem Steel City Hospital (Demo)', code: 'SSCH', hfr: 'IN3310000106', thota: 'TN/THOTA/2022/0106', valid: '2032-02-28', district: 'Salem', city: 'Salem', lat: 11.6643, lng: 78.146, cap: { transplant_organs: ['KIDNEY'], retrieval_centre: true, icu_beds: 35 } }),
  };
  await db.query(
    `INSERT INTO organizations(type, name, hfr_id, thota_reg_no, thota_valid_until, district, city, state, lat, lng, address, phone, email, capabilities, status, contact)
     VALUES ('HOSPITAL','Nellai Medical Centre (Demo application)','IN3310000107','TN/THOTA/2026/0107','2031-08-31','Tirunelveli','Tirunelveli',$1,8.7139,77.7567,'High Ground Road, Tirunelveli','0462-2500000','admin@nellai.demo','{"transplant_organs":["KIDNEY","CORNEA"],"retrieval_centre":true,"icu_beds":30}','PENDING',$2)`,
    [config.stateName, JSON.stringify({ name: 'Dr. Revathi Sundaram', email: 'admin.nellai@demo.in', designation: 'Medical Superintendent' })],
  );

  let hpr = 10;
  const user = async (orgId: string, email: string, name: string, roles: string[], designation: string, clinical = true) =>
    (
      await db.one<any>(
        `INSERT INTO users(org_id, kind, name, email, phone, password_hash, roles, designation, hpr_id, hpr_verified) VALUES ($1,'STAFF',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [orgId, name, email, `90000000${String(hpr).padStart(2, '0')}`, pw, roles, designation, clinical ? `71-1000-2000-${String(3000 + hpr++)}` : (hpr++, null), clinical],
      )
    ).id as string;

  const U: Record<string, string> = {};
  U.sotto = await user(STATE, 'sotto@demo.in', 'Dr. Meenakshi Sundaram', ['SOTTO_OFFICER'], 'Member Secretary, SOTTO');
  U.sotto2 = await user(STATE, 'sotto2@demo.in', 'Dr. Abdul Kareem', ['SOTTO_OFFICER'], 'Deputy Director, SOTTO');
  U.sysadmin = await user(STATE, 'admin@demo.in', 'State IT Cell', ['SYSTEM_ADMIN'], 'Platform administrator', false);
  U.c1 = await user(STATE, 'committee1@demo.in', 'Justice (Retd.) K. Ramasamy', ['AUTH_COMMITTEE'], 'Chair, Authorisation Committee', false);
  U.c2 = await user(STATE, 'committee2@demo.in', 'Dr. Shanthi Kumar', ['AUTH_COMMITTEE'], 'Member, Authorisation Committee');
  U.c3 = await user(STATE, 'committee3@demo.in', 'Mr. Joseph Arul', ['AUTH_COMMITTEE'], 'Member (Health Dept.)', false);

  U.chAdmin = await user(H.chennai, 'admin.chennai@demo.in', 'Dr. Ravi Natarajan', ['HOSPITAL_ADMIN', 'BRAIN_DEATH_BOARD'], 'Medical Superintendent');
  U.chCoord = await user(H.chennai, 'coord.chennai@demo.in', 'Anitha Joseph', ['TRANSPLANT_COORDINATOR'], 'Senior Transplant Coordinator', false);
  U.chCoord2 = await user(H.chennai, 'coord2.chennai@demo.in', 'Prakash Iyer', ['TRANSPLANT_COORDINATOR'], 'Transplant Coordinator', false);
  U.chIcu = await user(H.chennai, 'icu.chennai@demo.in', 'Dr. Fathima Basha', ['ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD'], 'Consultant Intensivist');
  U.chNeuro = await user(H.chennai, 'neuro.chennai@demo.in', 'Dr. Senthil Murugan', ['BRAIN_DEATH_BOARD'], 'Consultant Neurologist');
  U.chPanel = await user(H.chennai, 'panel.chennai@demo.in', 'Dr. Kavitha Krishnan', ['BRAIN_DEATH_BOARD'], 'Panel physician (nominated)');
  U.chSurg = await user(H.chennai, 'surgeon.chennai@demo.in', 'Dr. Arun Subramanian', ['TRANSPLANT_SURGEON'], 'Head, Multi-organ Transplant');
  U.chLab = await user(H.chennai, 'lab.chennai@demo.in', 'Dr. Mary Thomas', ['HLA_LAB'], 'Head, Transplant Immunology');
  U.chLog = await user(H.chennai, 'logistics.chennai@demo.in', 'Insp. Harish Kumar', ['LOGISTICS'], 'Green-corridor liaison', false);

  U.kvCoord = await user(H.kovai, 'coord.kovai@demo.in', 'Divya Selvam', ['TRANSPLANT_COORDINATOR'], 'Transplant Coordinator', false);
  U.kvSurg = await user(H.kovai, 'surgeon.kovai@demo.in', 'Dr. Gopal Krishnan', ['TRANSPLANT_SURGEON'], 'Liver & Kidney Transplant Surgeon');
  U.kvLab = await user(H.kovai, 'lab.kovai@demo.in', 'Dr. Uma Pillai', ['HLA_LAB'], 'Immunology Lab');
  U.kvAdmin = await user(H.kovai, 'admin.kovai@demo.in', 'Dr. Bala Sundaram', ['HOSPITAL_ADMIN'], 'Medical Director');

  U.mdCoord = await user(H.madurai, 'coord.madurai@demo.in', 'Revathi Arumugam', ['TRANSPLANT_COORDINATOR'], 'Transplant Coordinator', false);
  U.mdSurg = await user(H.madurai, 'surgeon.madurai@demo.in', 'Dr. Imran Rahman', ['TRANSPLANT_SURGEON', 'HLA_LAB'], 'Nephrology & Transplant');
  U.mdIcu = await user(H.madurai, 'icu.madurai@demo.in', 'Dr. Deepa Raman', ['ICU_PHYSICIAN'], 'Intensivist');

  U.vlCoord = await user(H.vellore, 'coord.vellore@demo.in', 'Shalini Thomas', ['TRANSPLANT_COORDINATOR'], 'Transplant Coordinator', false);
  U.vlSurg = await user(H.vellore, 'surgeon.vellore@demo.in', 'Dr. Joseph Pillai', ['TRANSPLANT_SURGEON'], 'Cardiothoracic Transplant');
  U.vlLab = await user(H.vellore, 'lab.vellore@demo.in', 'Dr. Nisha Kumar', ['HLA_LAB'], 'Transplant Immunology');

  U.trCoord = await user(H.trichy, 'coord.trichy@demo.in', 'Sangeetha Murugan', ['TRANSPLANT_COORDINATOR', 'HLA_LAB'], 'Transplant Coordinator', false);
  U.trSurg = await user(H.trichy, 'surgeon.trichy@demo.in', 'Dr. Dinesh Kumar', ['TRANSPLANT_SURGEON'], 'Renal Transplant Surgeon');

  U.slCoord = await user(H.salem, 'coord.salem@demo.in', 'Meena Krishnan', ['TRANSPLANT_COORDINATOR', 'HLA_LAB', 'LOGISTICS'], 'Transplant Coordinator', false);
  U.slIcu = await user(H.salem, 'icu.salem@demo.in', 'Dr. Vignesh Raman', ['ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD'], 'Intensivist');
  U.slAdmin = await user(H.salem, 'admin.salem@demo.in', 'Dr. Lakshmi Natarajan', ['HOSPITAL_ADMIN', 'BRAIN_DEATH_BOARD'], 'Medical Superintendent');
  U.slNeuro = await user(H.salem, 'neuro.salem@demo.in', 'Dr. Karthik Iyer', ['BRAIN_DEATH_BOARD'], 'Neurosurgeon');
  U.slPanel = await user(H.salem, 'panel.salem@demo.in', 'Dr. Ayesha Rahman', ['BRAIN_DEATH_BOARD'], 'Panel physician (nominated)');

  // ---------------- Citizens ----------------
  const priya = await db.one<any>(
    `INSERT INTO users(kind, name, phone, roles, abha_id, aadhaar_last4, aadhaar_token, identity_verified_at, dob, sex, district) VALUES ('CITIZEN','Priya Raman','9876543210','{CITIZEN}','91-2345-6789-0123',$1,$2, now(), '1994-04-12','F','Chennai') RETURNING id`,
    [aadhaar('23456789012').slice(-4), peppered(`aadhaar:${aadhaar('23456789012')}`)],
  );
  const pledgeContent = { organs: ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'CORNEA'], tissues: ['SKIN', 'HEART_VALVES'] };
  await db.query(
    `INSERT INTO pledges(user_id, pledge_no, organs, tissues, nominees, care_preferences, signature) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [priya.id, await nextCode('PL'), pledgeContent.organs, pledgeContent.tissues, JSON.stringify([{ name: 'Raman Krishnan', relationship: 'Father', phone: '9876543211' }]), JSON.stringify({ faith: 'Hindu', faithCounsellor: true, bodyReleaseUrgency: 'SAME_DAY', language: 'ta' }), JSON.stringify(signRecord(priya.id, 'Priya Raman', 'seed'))],
  );
  const patientUser = await db.one<any>(`INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district) VALUES ('CITIZEN','Mohammed Basha','9876500001','{CITIZEN}', now(), '1979-09-01','M','Coimbatore') RETURNING id`);

  // ---------------- Waiting list ----------------
  const RH: Record<string, string[]> = {
    KIDNEY: [H.chennai, H.kovai, H.madurai, H.vellore, H.trichy, H.salem],
    LIVER: [H.chennai, H.kovai, H.madurai, H.vellore],
    HEART: [H.chennai, H.kovai, H.vellore],
    LUNGS: [H.chennai, H.vellore],
    PANCREAS: [H.chennai, H.vellore],
    CORNEA: [H.chennai, H.kovai, H.madurai, H.trichy],
  };
  const counts: Record<string, number> = { KIDNEY: 34, LIVER: 12, HEART: 7, LUNGS: 5, PANCREAS: 3, CORNEA: 9 };
  const creatorFor: Record<string, string> = { [H.chennai]: U.chCoord, [H.kovai]: U.kvCoord, [H.madurai]: U.mdCoord, [H.vellore]: U.vlCoord, [H.trichy]: U.trCoord, [H.salem]: U.slCoord };
  const recipients: { id: string; organ: string; hospital: string; bg: string }[] = [];
  for (const [organ, count] of Object.entries(counts)) {
    for (let i = 0; i < count; i++) {
      const sex = rand() < 0.62 ? 'M' : 'F';
      const age = organ === 'CORNEA' ? 20 + Math.floor(rand() * 55) : rand() < 0.08 ? 6 + Math.floor(rand() * 11) : 22 + Math.floor(rand() * 45);
      const hospital = pick(RH[organ]);
      const bg = pick(BG);
      const sensitised = organ === 'KIDNEY' && rand() < 0.2;
      const unacceptable = sensitised ? [...pickN(HLA_A, 1), ...pickN(HLA_B, 2), ...pickN(HLA_DR, 1)] : [];
      const weight = age < 16 ? 20 + age * 2.5 : 48 + Math.round(rand() * 35);
      const urgency: any = {};
      if (organ === 'LIVER') {
        if (rand() < 0.08) urgency.status = 'SUPER_URGENT';
        urgency.meld = 12 + Math.floor(rand() * 26);
      }
      if (organ === 'HEART' || organ === 'LUNGS') urgency.status = pick(['1', '2', '2', '3']);
      const listedDaysAgo = Math.floor(rand() * 1600) + 10;
      const name = `${pick(sex === 'M' ? FIRST_M : FIRST_F)} ${pick(LAST)}`;
      const r = await db.one<any>(
        `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, phone, district, blood_group, hla, unacceptable_antigens, cpra, height_cm, weight_kg, listing_date, dialysis_start, urgency, clinical, consents, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
        [
          await nextCode('RC'), hospital, organ, name, sex, daysAgo(age * 365 + Math.floor(rand() * 300)), `8${String(100000000 + Math.floor(rand() * 899999999)).slice(0, 9)}`,
          pick(DISTRICTS), bg, JSON.stringify(hla()), unacceptable, sensitised ? 60 + Math.floor(rand() * 39) : Math.floor(rand() * 20),
          age < 16 ? 100 + age * 4 : 150 + Math.round(rand() * 30), weight, daysAgo(listedDaysAgo), organ === 'KIDNEY' ? daysAgo(listedDaysAgo + Math.floor(rand() * 400)) : null,
          JSON.stringify(urgency), JSON.stringify({ diabetes: rand() < 0.3, prevTransplants: rand() < 0.07 ? 1 : 0, priorLivingDonor: rand() < 0.03 }), JSON.stringify({ hcvPositiveDonor: rand() < 0.15, dataSharing: true }), creatorFor[hospital],
        ],
      );
      recipients.push({ id: r.id, organ, hospital, bg });
    }
  }
  // Patient linked to the demo citizen (already transplanted, can write a gratitude letter)
  const patientRec = await db.one<any>(
    `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, phone, district, blood_group, hla, cpra, weight_kg, listing_date, dialysis_start, status, status_reason, linked_user_id, created_by)
     VALUES ($1,$2,'KIDNEY','Mohammed Basha','M','1979-09-01','9876500001','Coimbatore','B+',$3,10,68,$4,$5,'TRANSPLANTED','Deceased donor transplant',$6,$7) RETURNING id`,
    [await nextCode('RC'), H.kovai, JSON.stringify({ A: ['A2', 'A24'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }), daysAgo(900), daysAgo(1300), patientUser.id, U.kvCoord],
  );
  // A second listing for the same citizen that is still waiting (shows the active waiting-list view)
  await db.query(
    `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, phone, district, blood_group, hla, cpra, weight_kg, listing_date, status, linked_user_id, created_by)
     VALUES ($1,$2,'CORNEA','Mohammed Basha','M','1979-09-01','9876500001','Coimbatore','B+','{}',0,68,$3,'ACTIVE',$4,$5)`,
    [await nextCode('RC'), H.kovai, daysAgo(120), patientUser.id, U.kvCoord],
  );

  // ---------------- Donor case 1: ready for allocation (Chennai) ----------------
  const c1 = await db.one<any>(
    `INSERT INTO donor_cases(case_no, hospital_id, stage, patient_ref, donor_name, age, sex, blood_group, height_cm, weight_kg, cause_of_death, gcs, is_mlc, police_clearance, hla, virology, labs, comorbidities, family, care_preferences, created_by, created_at)
     VALUES ($1,$2,'ALLOCATION','MRD-458812','Suresh Kumar (demo)',34,'M','B+',172,70,'Road traffic accident — severe traumatic brain injury',3,true,'GRANTED',$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, case_no`,
    [
      await nextCode('DC'), H.chennai,
      JSON.stringify({ A: ['A2', 'A11'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }),
      JSON.stringify({ hiv: 'NEG', hbsag: 'NEG', hcv: 'NEG', hbcab: 'NEG' }),
      JSON.stringify({ creatinine: 1.0, bilirubin: 0.9, sgpt: 38, sodium: 141, ejectionFraction: 60 }),
      JSON.stringify({ diabetes: false, hypertension: false }),
      JSON.stringify({ decision: 'GRANTED', consenterName: 'Lakshmi Kumar', relationship: 'Wife', organsConsented: ['KIDNEY', 'LIVER', 'HEART', 'CORNEA'], tissuesConsented: [], counsellorName: 'Anitha Joseph', recordedAt: hoursAgo(5) }),
      JSON.stringify({ faith: 'Hindu', faithCounsellor: true, bodyReleaseUrgency: 'BEFORE_SUNSET', lastRitesNotes: 'Family requests body release before sunset for cremation rites.' }),
      U.chIcu, hoursAgo(20),
    ],
  );
  const board = [U.chAdmin, U.chPanel, U.chNeuro, U.chIcu];
  const findings = { pupilsFixed: true, cornealReflexAbsent: true, oculocephalicAbsent: true, vestibuloOcularAbsent: true, gagCoughAbsent: true, motorResponseAbsent: true, apnoeaTestPositive: true, paco2AtEnd: 62, preconditionsMet: true };
  await db.query(`INSERT INTO brain_death_tests(case_id, test_no, performed_at, board, findings, result, recorded_by) VALUES ($1,1,$2,$3,$4,'CONFIRMED',$5),($1,2,$6,$3,$4,'CONFIRMED',$5)`, [c1.id, hoursAgo(16), board, JSON.stringify(findings), U.chNeuro, hoursAgo(9)]);
  const chHosp = 'Chennai Central Multispeciality Hospital (Demo)';
  const c1Board = [
    { name: 'Dr. Ravi Natarajan', designation: 'Registered medical practitioner in charge of the hospital', signed: true },
    { name: 'Dr. Kavitha Krishnan', designation: 'Registered medical practitioner nominated from the panel', signed: true },
    { name: 'Dr. Senthil Murugan', designation: 'Neurologist', signed: true },
    { name: 'Dr. Fathima Basha', designation: 'Medical officer treating the patient', signed: true },
  ];
  const realForms: Record<string, Buffer> = {
    FORM_10_BRAIN_STEM_DEATH: await form10Pdf({ hospital: chHosp, patientRef: 'MRD-458812', name: 'Suresh Kumar (demo)', age: 34, sex: 'M', cause: 'Road traffic accident with severe traumatic brain injury', test1: new Date(hoursAgo(16)), test2: new Date(hoursAgo(9)), members: c1Board }),
    FORM_8_FAMILY_CONSENT: await form8Pdf({ hospital: chHosp, name: 'Suresh Kumar (demo)', age: 34, sex: 'M', consenter: 'Lakshmi Kumar', relation: 'Wife', organs: ['KIDNEY', 'LIVER', 'HEART', 'CORNEA'], when: new Date(hoursAgo(5)) }),
  };
  for (const [t, title] of [['FORM_10_BRAIN_STEM_DEATH', 'Form 10 Brain-stem death certificate'], ['FORM_8_FAMILY_CONSENT', 'Form 8 Family consent'], ['POLICE_NOC', 'Police NOC'], ['HLA_REPORT', 'HLA typing report'], ['DONOR_WORKUP', 'Donor work-up']] as const)
    await demoDoc('donor_case', c1.id, t, title, U.chCoord, U.chCoord2, H.chennai, realForms[t]);
  for (const [organ, lat] of [['KIDNEY', 'LEFT'], ['KIDNEY', 'RIGHT'], ['LIVER', null], ['HEART', null], ['CORNEA', null]] as const)
    await db.query('INSERT INTO case_organs(case_id, organ, laterality, quality) VALUES ($1,$2,$3,$4)', [c1.id, organ, lat, JSON.stringify({ assessment: organ === 'HEART' ? 'EF 60%, normal echo' : 'Good function' })]);

  // ---------------- Donor case 2: in brain-stem death testing (Salem) ----------------
  const c2 = await db.one<any>(
    `INSERT INTO donor_cases(case_no, hospital_id, stage, patient_ref, donor_name, age, sex, blood_group, height_cm, weight_kg, cause_of_death, gcs, is_mlc, police_clearance, created_by, created_at)
     VALUES ($1,$2,'BRAIN_DEATH_TESTING','SSCH-77120','Kavitha Selvam (demo)',52,'F','O+',158,61,'Spontaneous intracranial haemorrhage (stroke)',3,false,'NOT_REQUIRED',$3,$4) RETURNING id`,
    [await nextCode('DC'), H.salem, U.slIcu, hoursAgo(9)],
  );
  await db.query(`INSERT INTO brain_death_tests(case_id, test_no, performed_at, board, findings, result, recorded_by) VALUES ($1,1,$2,$3,$4,'CONFIRMED',$5)`, [c2.id, hoursAgo(7), [U.slAdmin, U.slPanel, U.slNeuro, U.slIcu], JSON.stringify(findings), U.slIcu]);
  // A Form 10 filled in too early, for the AI form checker to catch: second examination only
  // 4.5 hours after the first, and the neurologist has not signed.
  await demoDoc('donor_case', c2.id, 'FORM_10_BRAIN_STEM_DEATH', 'Form 10 draft', U.slIcu, null, H.salem, await form10Pdf({
    hospital: 'Salem Steel City Hospital (Demo)', patientRef: 'SSCH-77120', name: 'Kavitha Selvam (demo)', age: 52, sex: 'F', cause: 'Spontaneous intracranial haemorrhage (stroke)',
    test1: new Date(hoursAgo(7)), test2: new Date(hoursAgo(2.5)),
    members: [
      { name: 'Dr. Lakshmi Natarajan', designation: 'Registered medical practitioner in charge of the hospital', signed: true },
      { name: 'Dr. Ayesha Rahman', designation: 'Registered medical practitioner nominated from the panel', signed: true },
      { name: 'Dr. Karthik Iyer', designation: 'Neurosurgeon', signed: false },
      { name: 'Dr. Vignesh Raman', designation: 'Medical officer treating the patient', signed: true },
    ],
  }));

  // ---------------- Donor case 3: new ICU alert (Madurai) ----------------
  await db.query(
    `INSERT INTO donor_cases(case_no, hospital_id, stage, patient_ref, age, sex, cause_of_death, gcs, is_mlc, police_clearance, created_by) VALUES ($1,$2,'ALERT','MTC-30981',41,'M','Hypoxic brain injury after cardiac arrest',3,false,'NOT_REQUIRED',$3)`,
    [await nextCode('DC'), H.madurai, U.mdIcu],
  );

  // ---------------- Donor case 4: historical, completed (Coimbatore) ----------------
  const c4 = await db.one<any>(
    `INSERT INTO donor_cases(case_no, hospital_id, stage, patient_ref, age, sex, blood_group, cause_of_death, gcs, is_mlc, police_clearance, hla, virology, family, cross_clamp_at, created_by, created_at)
     VALUES ($1,$2,'CLOSED','KMI-11203',29,'M','B+','Road traffic accident',3,true,'GRANTED',$3,$4,$5,$6,$7,$8) RETURNING id`,
    [await nextCode('DC'), H.kovai, JSON.stringify({ A: ['A2', 'A24'], B: ['B35', 'B44'], DR: ['DR15', 'DR4'] }), JSON.stringify({ hiv: 'NEG', hbsag: 'NEG', hcv: 'NEG' }), JSON.stringify({ decision: 'GRANTED', consenterName: 'Selvi Murugan', consenterPhone: '9876500003', relationship: 'Mother', organsConsented: ['KIDNEY', 'LIVER'] }), hoursAgo(24 * 120), U.kvCoord, hoursAgo(24 * 121)],
  );
  await db.query(`INSERT INTO case_organs(case_id, organ, laterality, status, recipient_id, hospital_id, quality) VALUES ($1,'KIDNEY','LEFT','TRANSPLANTED',$2,$3,'{"coldIschaemiaHours":7.5}')`, [c4.id, patientRec.id, H.kovai]);
  await db.query(`INSERT INTO case_organs(case_id, organ, status, discard_reason) VALUES ($1,'LIVER','DISCARDED','Severe steatosis on biopsy (>60% macrovesicular)')`, [c4.id]);
  await db.query(`INSERT INTO outcomes(recipient_id, followup_day, graft_functioning, patient_alive, creatinine, recorded_by) VALUES ($1,30,true,true,1.2,$2),($1,90,true,true,1.1,$2)`, [patientRec.id, U.kvSurg]);
  // Hospital-approved communication with the patient and the donor family (published), plus one draft awaiting approval
  const pub = `INSERT INTO citizen_updates(audience, entity_id, hospital_id, kind, title, body, status, trigger, created_by, published_by, published_at) VALUES ($1,$2,$3,$4,$5,$6,'PUBLISHED','manual',$7,$7,$8)`;
  await db.query(pub, ['RECIPIENT', patientRec.id, H.kovai, 'MILESTONE', 'Your kidney transplant is complete', 'Your transplant has been recorded. Follow-up visits are planned at 1 week, 1 month, 3 months, 6 months and 1 year. Take your anti-rejection medicines exactly as prescribed.', U.kvCoord, hoursAgo(24 * 119)]);
  await db.query(pub, ['RECIPIENT', patientRec.id, H.kovai, 'ACTION', '6-month review due', 'Please book your 6-month review with the transplant clinic (blood tests and ultrasound). Bring your medicine card.', U.kvCoord, hoursAgo(24 * 3)]);
  await db.query(pub, ['DONOR_FAMILY', c4.id, H.kovai, 'MILESTONE', 'Your family’s gift has saved a life', 'A kidney donated by your son has been transplanted successfully. The recipient is doing well at three months. The recipient and their family remain anonymous, as the law requires. With deepest gratitude from the hospital and the State transplant network.', U.kvCoord, hoursAgo(24 * 30)]);
  await db.query(`INSERT INTO letters(recipient_id, case_id, author_user, body, language, status, moderated_by, moderated_at) VALUES ($1,$2,$3,$4,'en','APPROVED',$5,$6)`, [
    patientRec.id, c4.id, patientUser.id,
    'To the family who said yes on the hardest day of your lives — I was on dialysis for four years. Today I walked my daughter to school for the first time in years. I think of your son every morning and I promise to take care of this gift. With love and gratitude, a recipient.',
    U.kvCoord, hoursAgo(24 * 20),
  ]);
  await db.query(
    `INSERT INTO citizen_updates(audience, entity_id, hospital_id, kind, title, body, status, trigger) VALUES ('DONOR_FAMILY',$1,$2,'INFO','Thank you from Chennai Central Multispeciality Hospital','Your family’s decision is being honoured with the utmost care. We will let you know, with your permission, when the organs have helped patients.','DRAFT','consent_recorded')`,
    [c1.id, H.chennai],
  );
  await db.query(`INSERT INTO users(kind, name, phone, roles, identity_verified_at, dob, sex, district) VALUES ('CITIZEN','Meena Arumugam','9876500002','{CITIZEN}', now(), '1986-03-21','F','Chennai'), ('CITIZEN','Selvi Murugan','9876500003','{CITIZEN}', now(), '1968-07-10','F','Coimbatore')`);

  // ---------------- Living donor pairs ----------------
  const kidneyRecips = recipients.filter((r) => r.organ === 'KIDNEY');
  const pairDefs: [string, string, string, string, string][] = [
    // [recipient bg, donor bg, relationship, donor name, hospital key]
    ['A+', 'B+', 'WIFE', 'Meena Arumugam', 'chennai'],
    ['B+', 'A+', 'BROTHER', 'Karthik Selvam', 'kovai'],
    ['O+', 'A+', 'MOTHER', 'Lakshmi Pillai', 'vellore'],
    ['A+', 'O+', 'SISTER', 'Priya Natarajan', 'madurai'],
    ['B+', 'AB+', 'FATHER', 'Gopal Iyer', 'trichy'],
    ['AB+', 'B+', 'HUSBAND', 'Rajesh Kumar', 'chennai'],
  ];
  const hmap: Record<string, string> = { chennai: H.chennai, kovai: H.kovai, vellore: H.vellore, madurai: H.madurai, trichy: H.trichy };
  for (const [rbg, dbg, rel, dname, hk] of pairDefs) {
    const rr = await db.one<any>(
      `INSERT INTO recipients(registry_id, hospital_id, organ, name, sex, dob, district, blood_group, hla, cpra, weight_kg, listing_date, dialysis_start, created_by) VALUES ($1,$2,'KIDNEY',$3,$4,$5,$6,$7,$8,10,62,$9,$10,$11) RETURNING id`,
      [await nextCode('RC'), hmap[hk], `${pick(FIRST_M)} ${pick(LAST)}`, 'M', daysAgo(365 * (30 + Math.floor(rand() * 25))), pick(DISTRICTS), rbg, JSON.stringify(hla()), daysAgo(300), daysAgo(500), creatorFor[hmap[hk]]],
    );
    const cat = ['WIFE', 'HUSBAND'].includes(rel) ? 'SPOUSE' : 'NEAR_RELATIVE';
    const lp = await db.one<any>(
      `INSERT INTO living_pairs(pair_no, hospital_id, recipient_id, donor_name, donor_dob, donor_sex, donor_phone, donor_blood_group, donor_hla, donor_weight_kg, relationship, relation_category, status, compatibility, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,65,$10,$11,'IN_EXCHANGE_POOL',$12,$13) RETURNING id`,
      [await nextCode('LP'), hmap[hk], rr.id, dname, daysAgo(365 * (32 + Math.floor(rand() * 20))), ['WIFE', 'MOTHER', 'SISTER'].includes(rel) ? 'F' : 'M', dname === 'Meena Arumugam' ? '9876500002' : null, dbg, JSON.stringify(hla()), rel, cat, JSON.stringify({ abo: false, compatible: false }), creatorFor[hmap[hk]]],
    );
    if (dname === 'Meena Arumugam') {
      for (const d of ['FORM_2_SPOUSE', 'RELATIONSHIP_PROOF', 'DONOR_FITNESS', 'IDENTITY_PROOF']) await demoDoc('living_pair', lp.id, d, d.replace(/_/g, ' '), U.chCoord, U.chCoord2, H.chennai);
      await db.query(
        `INSERT INTO citizen_updates(audience, entity_id, hospital_id, kind, title, body, status, trigger, created_by, published_by, published_at) VALUES ('LIVING_DONOR',$1,$2,'INFO','You are in the State paired-exchange pool','Your kidney and your husband''s blood group do not match, so you have joined the paired-exchange pool. When a compatible swap is found and approved by the State, we will contact you. Nothing changes in your daily routine until then.','PUBLISHED','manual',$3,$3,$4)`,
        [lp.id, H.chennai, U.chCoord, hoursAgo(24 * 18)],
      );
    }
    await db.query(`INSERT INTO committee_hearings(pair_id, scheduled_at, venue, members, decision, decision_notes, decided_by, decided_at) VALUES ($1,$2,'SOTTO Hall, Chennai',$3,'APPROVED','Relationship verified; voluntary donation; no financial consideration.',$4,$2)`, [lp.id, hoursAgo(24 * 20), [U.c1, U.c2, U.c3], U.c2]);
  }
  // A pair awaiting documents with an integrity flag (unrelated donor)
  const flagged = await db.one<any>(
    `INSERT INTO living_pairs(pair_no, hospital_id, recipient_id, donor_name, donor_dob, donor_sex, donor_blood_group, donor_hla, relationship, relation_category, status, compatibility, created_by)
     VALUES ($1,$2,$3,'Ramesh (friend)','1990-02-14','M','O+',$4,'FRIEND','OTHER','DOCS_PENDING','{"abo":true,"compatible":true}',$5) RETURNING id`,
    [await nextCode('LP'), H.chennai, kidneyRecips.find((r) => r.hospital === H.chennai)!.id, JSON.stringify(hla()), U.chCoord],
  );
  await db.query(`INSERT INTO risk_flags(entity_type, entity_id, code, severity, details) VALUES ('living_pair',$1,'UNRELATED_DONOR','MEDIUM','Donor is not a near relative or spouse: Authorisation Committee must establish affection/attachment and absence of payment.')`, [flagged.id]);

  const hist = await seedHistory({ H, U, pw, stateOrg: STATE });
  const blood = await seedBlood({ pw, hospitals: H });
  await seedBloodOps({ hospitals: H });
  await seedEsign({ hospitals: H });
  console.log(`[seed] blood: ${blood.banks} blood centres, ${blood.donors} donors, ${blood.donations} donations`);
  console.log(`[seed] history: ${hist.hospitals} hospitals, ${hist.transplants} past deceased-donor transplants`);
  await audit(SYSTEM_ACTOR, 'system.seeded', null, null, { hospitals: hist.hospitals, recipients: recipients.length });
  console.log(`[seed] done. Demo staff password for every account: ${DEMO_PASSWORD}`);
  console.log('[seed] e.g. coord.chennai@demo.in · sotto@demo.in · surgeon.kovai@demo.in · citizen mobile 9876543210');
  return true;
}
