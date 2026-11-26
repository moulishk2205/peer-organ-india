import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict } from '../lib/errors.js';
import { sha256, signRecord } from '../lib/crypto.js';
import { nextCode } from '../lib/ids.js';
import { audit, stableStringify, type Actor } from '../audit/audit.js';
import { notifyOrgRoles, notifyUsers } from '../notify/notify.js';
import { sms } from '../integrations/index.js';
import { renderSignedForm } from './pdf.js';

const SEX: Record<string, string> = { M: 'MALE', F: 'FEMALE', O: 'OTHER' };
const POSITION: Record<string, string> = {
  inCharge: 'Registered medical practitioner in charge of the hospital',
  nominated: 'Registered medical practitioner nominated from the panel',
  neuro: 'Neurologist / neurosurgeon',
  treating: 'Medical officer treating the patient',
};
const FINDINGS: [string, string][] = [
  ['preconditionsMet', 'Preconditions met'], ['pupilsFixed', 'Pupils fixed'], ['cornealReflexAbsent', 'Corneal reflex absent'], ['oculocephalicAbsent', 'Oculocephalic reflex absent'],
  ['vestibuloOcularAbsent', 'Vestibulo-ocular reflex absent'], ['gagCoughAbsent', 'Gag and cough absent'], ['motorResponseAbsent', 'No motor response'], ['apnoeaTestPositive', 'Apnoea test positive'],
];
export const FORM8_DECLARATION =
  'I, the person lawfully in possession of the body, having been told that brain-stem death has been certified by the Board of Medical Experts, give my consent for the removal of the organs and tissues listed below for therapeutic purposes. I understand that no payment or reward of any kind will be given or received, and that I may withdraw this consent before the retrieval begins.';

export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const hashToken = (t: string) => sha256(`esign:${t}`);
export const signLink = (t: string) => `${config.publicOrigin}/sign/${t}`;
const hashPayload = (p: unknown) => sha256(stableStringify(p));

async function hospitalOf(id: string) {
  return db.one<any>('SELECT name, city FROM organizations WHERE id = $1', [id]);
}

// ===================================================================== Form 8: family consent
export async function startForm8(actor: Actor, c: any, witness: { id: string; name: string; designation: string | null }) {
  const fam = c.family ?? {};
  if (fam.decision !== 'GRANTED') throw conflict('Record the family’s consent on the case first');
  if (!fam.consenterPhone) throw badRequest('Add the mobile number of the person giving consent, so the signing link can be sent');
  const h = await hospitalOf(c.hospital_id);
  const payload = {
    form: 'FORM_8', caseNo: c.case_no, hospital: { name: h.name, city: h.city },
    deceased: { name: c.donor_name ?? null, age: c.age, sexLabel: SEX[c.sex] ?? 'OTHER' },
    consenter: { name: fam.consenterName, relationship: fam.relationship },
    organs: fam.organsConsented ?? [], tissues: fam.tissuesConsented ?? [], counsellor: fam.counsellorName, consentRecordedAt: fam.recordedAt,
    declaration: FORM8_DECLARATION,
  };
  const token = newToken();
  const r = await db.tx(async () => {
    const open = await db.one('SELECT id FROM esign_requests WHERE case_id = $1 AND form = $2 AND status = $3', [c.id, 'FORM_8', 'PENDING']);
    if (open) throw conflict('Form 8 is already out for signature on this case');
    const req = await db.one<any>(
      `INSERT INTO esign_requests(request_no, case_id, form, payload, payload_hash, created_by, expires_at) VALUES ($1,$2,'FORM_8',$3,$4,$5, now() + interval '24 hours') RETURNING *`,
      [await nextCode('ES'), c.id, JSON.stringify(payload), hashPayload(payload), actor.userId],
    );
    await db.query(
      `INSERT INTO esign_signatures(request_id, signer_kind, signer_name, designation, phone, token_hash, token_sent_at, sort) VALUES ($1,'FAMILY',$2,$3,$4,$5, now(), 1)`,
      [req.id, fam.consenterName, `${fam.relationship} of the deceased (person lawfully in possession of the body)`, fam.consenterPhone, hashToken(token)],
    );
    await db.query(`INSERT INTO esign_signatures(request_id, signer_kind, signer_user_id, signer_name, designation, sort) VALUES ($1,'WITNESS',$2,$3,$4, 2)`, [req.id, witness.id, witness.name, `Witness: ${witness.designation ?? 'Transplant coordinator'}`]);
    return req;
  });
  await sms.send(fam.consenterPhone, `${h.name}: please read and sign the organ donation consent form for your family member. This link is personal and valid for 24 hours: ${signLink(token)}`);
  await audit(actor, 'esign.started', 'esign_request', r.id, { form: 'FORM_8', caseId: c.id });
  return { request: r, devLink: config.devShowOtp ? signLink(token) : undefined };
}

/** A fresh link for the family (the old one stops working). */
export async function resendFamilyLink(actor: Actor, requestId: string) {
  const s = await db.one<any>(`SELECT s.*, r.status AS req_status, r.case_id FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE s.request_id = $1 AND s.signer_kind = 'FAMILY'`, [requestId]);
  if (!s) throw badRequest('This request has no family signer');
  if (s.req_status !== 'PENDING' || s.status !== 'PENDING') throw conflict('The family has already responded');
  const token = newToken();
  await db.query(`UPDATE esign_signatures SET token_hash = $2, token_sent_at = now() WHERE id = $1`, [s.id, hashToken(token)]);
  await db.query(`UPDATE esign_requests SET expires_at = now() + interval '24 hours' WHERE id = $1`, [requestId]);
  await sms.send(s.phone, `Your organ donation consent signing link (valid 24 hours): ${signLink(token)}`);
  await audit(actor, 'esign.link_resent', 'esign_request', requestId, {});
  return { devLink: config.devShowOtp ? signLink(token) : undefined };
}

// ===================================================================== Form 10: Board certificate
export async function startForm10(actor: Actor, c: any) {
  const tests = await db.query<any>('SELECT test_no, performed_at, board, findings, result FROM brain_death_tests WHERE case_id = $1 ORDER BY test_no', [c.id]);
  if (tests.length < 2 || tests.some((t) => t.result !== 'CONFIRMED')) throw conflict('Both brain-stem death examinations must be recorded and confirmed first');
  const positions: Record<string, string> = tests[1].findings?.positions ?? {};
  const ids = tests[1].board as string[];
  const users = await db.query<any>(`SELECT id, name, designation FROM users WHERE id = ANY($1)`, [ids]);
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  const order = ['inCharge', 'nominated', 'neuro', 'treating'];
  const board = ids.map((id, i) => {
    const pos = Object.entries(positions).find(([, v]) => v === id)?.[0] ?? order[i];
    return { position: pos, userId: id, name: byId[id]?.name ?? 'Unknown', designation: POSITION[pos] ?? byId[id]?.designation ?? 'Board member' };
  }).sort((a, b) => order.indexOf(a.position) - order.indexOf(b.position));
  const h = await hospitalOf(c.hospital_id);
  const payload = {
    form: 'FORM_10', caseNo: c.case_no, hospital: { name: h.name, city: h.city },
    patient: { name: c.donor_name ?? null, ref: c.patient_ref ?? null, age: c.age, sexLabel: SEX[c.sex] ?? 'OTHER', cause: c.cause_of_death ?? null },
    tests: tests.map((t) => ({ testNo: t.test_no, at: new Date(t.performed_at).toISOString(), findings: FINDINGS.filter(([k]) => t.findings?.[k]).map(([, l]) => l) })),
    intervalHours: (new Date(tests[1].performed_at).getTime() - new Date(tests[0].performed_at).getTime()) / 3_600_000,
    board: board.map(({ position, name, designation }) => ({ position, name, designation })),
  };
  const r = await db.tx(async () => {
    const open = await db.one('SELECT id FROM esign_requests WHERE case_id = $1 AND form = $2 AND status = $3', [c.id, 'FORM_10', 'PENDING']);
    if (open) throw conflict('Form 10 is already out for signature on this case');
    const done = await db.one('SELECT id FROM esign_requests WHERE case_id = $1 AND form = $2 AND status = $3', [c.id, 'FORM_10', 'COMPLETED']);
    if (done) throw conflict('Form 10 has already been signed online for this case');
    const req = await db.one<any>(
      `INSERT INTO esign_requests(request_no, case_id, form, payload, payload_hash, created_by, expires_at) VALUES ($1,$2,'FORM_10',$3,$4,$5, now() + interval '48 hours') RETURNING *`,
      [await nextCode('ES'), c.id, JSON.stringify(payload), hashPayload(payload), actor.userId],
    );
    for (const [i, m] of board.entries())
      await db.query(`INSERT INTO esign_signatures(request_id, signer_kind, position, signer_user_id, signer_name, designation, sort) VALUES ($1,'BOARD',$2,$3,$4,$5,$6)`, [req.id, m.position, m.userId, m.name, m.designation, i + 1]);
    return req;
  });
  await notifyUsers(board.map((m) => m.userId), { type: 'esign', severity: 'warning', title: `Sign Form 10 for ${c.case_no}`, body: 'The brain-stem death certificate is ready for your signature.', link: `/staff/cases/${c.id}?tab=braindeath` }, { sms: true });
  await audit(actor, 'esign.started', 'esign_request', r.id, { form: 'FORM_10', caseId: c.id });
  return { request: r };
}

// ===================================================================== signing and completion
export async function recordSignature(signatureId: string, info: { method: string; ip: string | null; userAgent: string | null; aadhaarLast4?: string | null; attestSigner: string }) {
  return db.tx(async () => {
    const s = await db.one<any>(`SELECT s.*, r.payload_hash, r.status AS req_status, r.expires_at FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE s.id = $1 FOR UPDATE`, [signatureId]);
    if (!s) throw badRequest('Signature not found');
    if (s.req_status !== 'PENDING') throw conflict(`This form is ${String(s.req_status).toLowerCase()}`);
    if (new Date(s.expires_at) < new Date()) throw conflict('The signing window has closed. Ask the hospital for a new link.');
    if (s.status !== 'PENDING') throw conflict('Already signed');
    const attestation = { ...signRecord(info.attestSigner, s.signer_name, s.payload_hash), method: info.method };
    await db.query(
      `UPDATE esign_signatures SET status = 'SIGNED', method = $2, signed_at = now(), ip = $3, user_agent = $4, aadhaar_last4 = $5, attestation = $6 WHERE id = $1`,
      [s.id, info.method, info.ip, (info.userAgent ?? '').slice(0, 200), info.aadhaarLast4 ?? null, JSON.stringify(attestation)],
    );
    return s.request_id as string;
  });
}

/** When every signer has signed, render the PDF, file it on the case and close the request. */
export async function completeIfDone(actor: Actor, requestId: string) {
  const r = await db.one<any>(`SELECT r.*, c.hospital_id, c.case_no FROM esign_requests r JOIN donor_cases c ON c.id = r.case_id WHERE r.id = $1`, [requestId]);
  if (!r || r.status !== 'PENDING') return null;
  const sigs = await db.query<any>(`SELECT * FROM esign_signatures WHERE request_id = $1 ORDER BY sort`, [requestId]);
  if (sigs.some((s) => s.status !== 'SIGNED')) return null;
  const completedAt = new Date();
  const pdf = await renderSignedForm(r.form, r.payload, sigs, { requestNo: r.request_no, payloadHash: r.payload_hash, completedAt });
  const key = crypto.randomUUID();
  fs.writeFileSync(path.join(config.storageDir, key), pdf);
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');
  const docType = r.form === 'FORM_8' ? 'FORM_8_FAMILY_CONSENT' : 'FORM_10_BRAIN_STEM_DEATH';
  const signature = { kind: 'ONLINE_SIGNATURES', requestNo: r.request_no, payloadHash: r.payload_hash, signers: sigs.map((s) => ({ name: s.signer_name, role: s.designation, method: s.method, signedAt: s.signed_at, mac: s.attestation?.mac })) };
  const d = await db.one<any>(
    `INSERT INTO documents(entity_type, entity_id, doc_type, filename, mime, size_bytes, sha256, storage_key, status, signature, uploaded_by, uploaded_org)
     VALUES ('donor_case',$1,$2,$3,'application/pdf',$4,$5,$6,'UPLOADED',$7,$8,$9) RETURNING id`,
    [r.case_id, docType, `${r.form.toLowerCase().replace('_', '-')}-${r.case_no}-esigned.pdf`, pdf.length, sha, key, JSON.stringify(signature), r.created_by, r.hospital_id],
  );
  await db.query(`UPDATE esign_requests SET status = 'COMPLETED', completed_at = $2, document_id = $3 WHERE id = $1`, [requestId, completedAt.toISOString(), d!.id]);
  await audit(actor, 'esign.completed', 'esign_request', requestId, { form: r.form, document: d!.id, sha256: sha });
  await notifyOrgRoles(r.hospital_id, ['TRANSPLANT_COORDINATOR'], { type: 'esign', title: `${r.form === 'FORM_8' ? 'Form 8' : 'Form 10'} for ${r.case_no} is signed by everyone`, body: 'The signed PDF is in the case documents, ready for verification.', link: `/staff/cases/${r.case_id}?tab=documents` });
  return d!.id as string;
}

export async function declineSignature(actor: Actor, signatureId: string, reason: string) {
  const s = await db.one<any>(`SELECT s.*, r.status AS req_status, r.case_id, r.created_by, r.form, c.case_no, c.hospital_id FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id JOIN donor_cases c ON c.id = r.case_id WHERE s.id = $1`, [signatureId]);
  if (!s || s.req_status !== 'PENDING' || s.status !== 'PENDING') throw conflict('Nothing to decline');
  await db.query(`UPDATE esign_signatures SET status = 'DECLINED', declined_reason = $2, signed_at = now() WHERE id = $1`, [s.id, reason]);
  await db.query(`UPDATE esign_requests SET status = 'DECLINED', closed_reason = $2 WHERE id = $1`, [s.request_id, `${s.signer_name} declined: ${reason}`]);
  const title = `${s.form === 'FORM_8' ? 'Family consent form' : 'Form 10'} for ${s.case_no} was declined by ${s.signer_kind === 'FAMILY' ? 'the family' : s.signer_name}`;
  await notifyOrgRoles(s.hospital_id, ['TRANSPLANT_COORDINATOR'], { type: 'esign', severity: 'critical', title, body: reason, link: `/staff/cases/${s.case_id}` }, { sms: s.form === 'FORM_8' });
  await audit(actor, 'esign.declined', 'esign_request', s.request_id, { signer: s.signer_kind });
}

/** Background: requests past their window expire. */
export async function expireSignatureRequests() {
  const rows = await db.query<any>(`UPDATE esign_requests SET status = 'EXPIRED', closed_reason = 'Signing window closed' WHERE status = 'PENDING' AND expires_at < now() RETURNING id, case_id`);
  for (const r of rows) await db.query(`UPDATE esign_signatures SET token_hash = NULL WHERE request_id = $1`, [r.id]);
  return rows.length;
}
