import { db } from './index.js';
import { nextCode } from '../lib/ids.js';
import { SYSTEM_ACTOR } from '../audit/audit.js';
import { recordSignature, startForm10, startForm8 } from '../esign/service.js';

/**
 * Demo for online signatures: a Chennai donor case after both brain-stem death examinations and
 * family consent. Its Form 10 has two of the four Board signatures (the neurologist and the treating
 * doctor still to sign) and its Form 8 is waiting for the family member and the coordinator.
 */
export async function seedEsign(opts: { hospitals: Record<string, string> }) {
  const u = async (email: string) => (await db.one<any>('SELECT id, name, designation FROM users WHERE email = $1', [email]))!;
  const [inCharge, nominated, neuro, treating, coord] = await Promise.all(['admin.chennai@demo.in', 'panel.chennai@demo.in', 'neuro.chennai@demo.in', 'icu.chennai@demo.in', 'coord.chennai@demo.in'].map(u));
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const c = await db.one<any>(
    `INSERT INTO donor_cases(case_no, hospital_id, stage, patient_ref, donor_name, age, sex, blood_group, height_cm, weight_kg, cause_of_death, gcs, is_mlc, police_clearance, family, created_by, created_at)
     VALUES ($1,$2,'WORKUP','MRD-466120','Arjun Prakash (demo)',28,'M','O+',176,72,'Spontaneous intracranial haemorrhage (ruptured aneurysm)',3,false,'NOT_REQUIRED',$3,$4,$5) RETURNING *`,
    [
      await nextCode('DC'), opts.hospitals.chennai,
      JSON.stringify({ decision: 'GRANTED', consenterName: 'Kavya Prakash', consenterPhone: '9843012345', relationship: 'Mother', organsConsented: ['KIDNEY', 'LIVER', 'HEART', 'CORNEA'], tissuesConsented: ['HEART_VALVES', 'SKIN'], counsellorName: coord.name, recordedAt: hoursAgo(1.5), recordedBy: coord.id }),
      treating.id, hoursAgo(22),
    ],
  );
  const findings = { pupilsFixed: true, cornealReflexAbsent: true, oculocephalicAbsent: true, vestibuloOcularAbsent: true, gagCoughAbsent: true, motorResponseAbsent: true, apnoeaTestPositive: true, paco2AtEnd: 64, preconditionsMet: true, positions: { inCharge: inCharge.id, nominated: nominated.id, neuro: neuro.id, treating: treating.id } };
  const board = [inCharge.id, nominated.id, neuro.id, treating.id];
  await db.query(
    `INSERT INTO brain_death_tests(case_id, test_no, performed_at, board, findings, result, recorded_by) VALUES ($1,1,$2,$3,$4,'CONFIRMED',$5),($1,2,$6,$3,$4,'CONFIRMED',$5)`,
    [c.id, hoursAgo(13), board, JSON.stringify(findings), neuro.id, hoursAgo(6.5)],
  );
  await startForm10({ userId: neuro.id, orgId: opts.hospitals.chennai, ip: null }, c);
  const sigs = await db.query<any>(`SELECT s.id, s.signer_user_id FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE r.case_id = $1 AND r.form = 'FORM_10'`, [c.id]);
  for (const s of sigs.filter((x) => x.signer_user_id === inCharge.id || x.signer_user_id === nominated.id))
    await recordSignature(s.id, { method: 'STAFF_PASSWORD', ip: '10.10.4.21', userAgent: 'demo seed', attestSigner: s.signer_user_id });
  await startForm8(SYSTEM_ACTOR, c, coord);
}
