import { Router, type Request } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound, parse, unauthorized } from '../lib/errors.js';
import { decrypt, peppered, randomDigits, verifyPassword } from '../lib/crypto.js';
import { actorOf, assertOrgAccess, hasPerm, requireAuth, requireStaff } from '../auth/session.js';
import { verifyTotp } from '../auth/totp.js';
import { audit } from '../audit/audit.js';
import { esignProvider, sms } from '../integrations/index.js';
import { completeIfDone, declineSignature, hashToken, recordSignature, resendFamilyLink, startForm10, startForm8 } from '../esign/service.js';
import { renderSignedForm } from '../esign/pdf.js';

/**
 * Online signing of Form 8 (family consent) and Form 10 (Board of Medical Experts).
 * Family members sign from a personal link with a mobile OTP or Aadhaar eSign; staff sign in the
 * app and re-confirm with their password or authenticator code. Each signature attests to the hash
 * of the frozen form content; the completed PDF is filed on the case for second-person verification.
 */
export const esignRouter = Router();
const strict = rateLimit({ windowMs: 15 * 60_000, limit: config.isTest ? 10000 : 40, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } } });
const maskPhone = (p: string | null) => (p ? `••••••${p.slice(-4)}` : null);

async function caseFor(req: Request, caseId: string) {
  const c = await db.one<any>('SELECT * FROM donor_cases WHERE id = $1', [caseId]);
  if (!c) throw notFound('Case');
  await assertOrgAccess(req, c.hospital_id, 'donor_case', c.id);
  return c;
}

async function requestsFor(caseId: string, me: string) {
  const reqs = await db.query<any>(`SELECT id, request_no, form, status, payload_hash, document_id, created_by, created_at, expires_at, completed_at, closed_reason FROM esign_requests WHERE case_id = $1 ORDER BY created_at DESC`, [caseId]);
  const sigs = await db.query<any>(
    `SELECT id, request_id, signer_kind, position, signer_user_id, signer_name, designation, phone, status, method, aadhaar_last4, signed_at, declined_reason, token_sent_at, sort
       FROM esign_signatures WHERE request_id = ANY($1) ORDER BY sort`,
    [reqs.map((r) => r.id)],
  );
  return reqs.map((r) => ({
    ...r,
    signatures: sigs.filter((s) => s.request_id === r.id).map((s) => ({ ...s, phone: maskPhone(s.phone), mine: s.signer_user_id === me })),
  }));
}

// ===================================================================== staff
esignRouter.get('/cases/:caseId', requireAuth, requireStaff, async (req, res) => {
  const c = await caseFor(req, req.params.caseId as string);
  res.json(await requestsFor(c.id, req.user!.id));
});

esignRouter.get('/mine', requireAuth, requireStaff, async (req, res) => {
  res.json(
    await db.query(
      `SELECT s.id, s.signer_kind, r.form, r.request_no, r.expires_at, c.id AS case_id, c.case_no FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id JOIN donor_cases c ON c.id = r.case_id
        WHERE s.signer_user_id = $1 AND s.status = 'PENDING' AND r.status = 'PENDING' ORDER BY r.created_at`,
      [req.user!.id],
    ),
  );
});

esignRouter.post('/cases/:caseId/form8', requireAuth, requireStaff, async (req, res) => {
  if (!hasPerm(req, 'consent.record')) throw forbidden('Only the transplant coordinator sends the consent form');
  const c = await caseFor(req, req.params.caseId as string);
  const me = await db.one<any>('SELECT id, name, designation FROM users WHERE id = $1', [req.user!.id]);
  const out = await startForm8(actorOf(req), c, me);
  res.status(201).json({ requests: await requestsFor(c.id, req.user!.id), devLink: out.devLink });
});

esignRouter.post('/cases/:caseId/form10', requireAuth, requireStaff, async (req, res) => {
  if (!hasPerm(req, 'braindeath.record') && !hasPerm(req, 'consent.record')) throw forbidden();
  const c = await caseFor(req, req.params.caseId as string);
  await startForm10(actorOf(req), c);
  res.status(201).json({ requests: await requestsFor(c.id, req.user!.id) });
});

/** What a signer reads before signing: the frozen content, with the signatures collected so far. */
esignRouter.get('/requests/:id/preview.pdf', requireAuth, requireStaff, async (req, res) => {
  const r = await db.one<any>('SELECT * FROM esign_requests WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Signature request');
  await caseFor(req, r.case_id);
  const sigs = await db.query<any>('SELECT * FROM esign_signatures WHERE request_id = $1 ORDER BY sort', [r.id]);
  const pdf = await renderSignedForm(r.form, r.payload, sigs, { requestNo: `${r.request_no} (preview, not final)`, payloadHash: r.payload_hash, completedAt: new Date() });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${r.request_no}-preview.pdf"`);
  res.send(pdf);
});

esignRouter.post('/requests/:id/resend', requireAuth, requireStaff, async (req, res) => {
  const r = await db.one<any>('SELECT case_id, form FROM esign_requests WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Signature request');
  if (!hasPerm(req, 'consent.record')) throw forbidden();
  await caseFor(req, r.case_id);
  res.json(await resendFamilyLink(actorOf(req), req.params.id as string));
});

esignRouter.post('/requests/:id/cancel', requireAuth, requireStaff, async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().min(5).max(300) }), req.body);
  const r = await db.one<any>('SELECT * FROM esign_requests WHERE id = $1', [req.params.id]);
  if (!r) throw notFound('Signature request');
  await caseFor(req, r.case_id);
  if (r.created_by !== req.user!.id && !hasPerm(req, 'consent.record')) throw forbidden();
  if (r.status !== 'PENDING') throw conflict('Only a pending request can be cancelled');
  await db.query(`UPDATE esign_requests SET status = 'CANCELLED', closed_reason = $2 WHERE id = $1`, [r.id, reason]);
  await db.query(`UPDATE esign_signatures SET token_hash = NULL WHERE request_id = $1`, [r.id]);
  await audit(actorOf(req), 'esign.cancelled', 'esign_request', r.id, { reason });
  res.json(await requestsFor(r.case_id, req.user!.id));
});

/** A staff signer re-confirms who they are: authenticator code if enrolled, otherwise their password. */
esignRouter.post('/signatures/:id/sign', requireAuth, requireStaff, strict, async (req, res) => {
  const b = parse(z.object({ password: z.string().max(200).optional(), code: z.string().regex(/^\d{6}$/).optional(), agree: z.literal(true, { error: 'Confirm that you have read the form' }) }), req.body);
  const s = await db.one<any>(`SELECT s.*, r.case_id FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE s.id = $1`, [req.params.id]);
  if (!s) throw notFound('Signature');
  if (s.signer_user_id !== req.user!.id) throw forbidden('This signature belongs to someone else');
  const u = await db.one<any>('SELECT id, name, password_hash, mfa_enabled, mfa_secret_enc FROM users WHERE id = $1', [req.user!.id]);
  let method: 'STAFF_TOTP' | 'STAFF_PASSWORD';
  if (u.mfa_enabled) {
    if (!b.code || !verifyTotp(decrypt(u.mfa_secret_enc), b.code)) throw unauthorized('Incorrect authenticator code');
    method = 'STAFF_TOTP';
  } else {
    if (!b.password || !(await verifyPassword(b.password, u.password_hash))) throw unauthorized('Incorrect password');
    method = 'STAFF_PASSWORD';
  }
  const requestId = await recordSignature(s.id, { method, ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null, attestSigner: u.id });
  await audit(actorOf(req), 'esign.signed', 'esign_request', requestId, { kind: s.signer_kind, method });
  await completeIfDone(actorOf(req), requestId);
  res.json(await requestsFor(s.case_id, req.user!.id));
});

esignRouter.post('/signatures/:id/decline', requireAuth, requireStaff, async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().min(5).max(300) }), req.body);
  const s = await db.one<any>(`SELECT s.signer_user_id, r.case_id FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE s.id = $1`, [req.params.id]);
  if (!s) throw notFound('Signature');
  if (s.signer_user_id !== req.user!.id) throw forbidden();
  await declineSignature(actorOf(req), req.params.id as string, reason);
  res.json(await requestsFor(s.case_id, req.user!.id));
});

// ===================================================================== family (public, personal link)
async function byToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw notFound('Signing link');
  const s = await db.one<any>(
    `SELECT s.*, r.form, r.status AS req_status, r.payload, r.payload_hash, r.expires_at, r.request_no, r.document_id FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE s.token_hash = $1`,
    [hashToken(token)],
  );
  if (!s) throw notFound('This signing link is not valid any more. Ask the hospital to send a new one.');
  return s;
}

esignRouter.get('/public/:token', strict, async (req, res) => {
  const s = await byToken(req.params.token as string);
  const p = s.payload;
  res.json({
    form: s.form, requestNo: s.request_no, status: s.req_status, signatureStatus: s.status, expiresAt: s.expires_at, phone: maskPhone(s.phone),
    signer: { name: s.signer_name, designation: s.designation },
    hospital: p.hospital, deceased: p.deceased, consenter: p.consenter, organs: p.organs, tissues: p.tissues, counsellor: p.counsellor, declaration: p.declaration, payloadHash: s.payload_hash,
    aadhaarEsign: esignProvider.mode() === 'mock' || !!process.env.ESIGN_PROVIDER_URL,
  });
});

esignRouter.post('/public/:token/otp', strict, async (req, res) => {
  const b = parse(z.object({ method: z.enum(['MOBILE_OTP', 'AADHAAR_ESIGN']), aadhaar: z.string().regex(/^\d{12}$/).optional() }), req.body);
  const s = await byToken(req.params.token as string);
  if (s.req_status !== 'PENDING' || s.status !== 'PENDING') throw conflict('This form has already been answered');
  if (new Date(s.expires_at) < new Date()) throw conflict('The signing window has closed. Ask the hospital for a new link.');
  const recent = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM otp_challenges WHERE destination = $1 AND created_at > now() - interval '10 minutes'`, [`esign:${s.id}`]);
  if ((recent?.n ?? 0) >= 5) throw badRequest('Too many codes requested. Wait 10 minutes.');
  const code = randomDigits(6);
  let last4: string | null = null;
  if (b.method === 'AADHAAR_ESIGN') {
    if (!b.aadhaar) throw badRequest('Enter your Aadhaar number');
    const r = await esignProvider.start(b.aadhaar);
    if (!r.ok) throw badRequest(r.reason);
    last4 = r.last4;
  }
  await db.query(`INSERT INTO otp_challenges(destination, purpose, code_hash, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`, [`esign:${s.id}`, `ESIGN_${b.method}${last4 ? `:${last4}` : ''}`, peppered(`${s.id}:${b.method}:${code}`)]);
  if (b.method === 'MOBILE_OTP') await sms.send(s.phone, `${code} is your code to sign the organ donation consent form. Do not share it.`);
  res.json({ sent: true, to: b.method === 'MOBILE_OTP' ? maskPhone(s.phone) : 'your Aadhaar-linked mobile', ...(config.devShowOtp ? { devCode: code } : {}) });
});

esignRouter.post('/public/:token/sign', strict, async (req, res) => {
  const b = parse(z.object({ method: z.enum(['MOBILE_OTP', 'AADHAAR_ESIGN']), code: z.string().regex(/^\d{6}$/), agree: z.literal(true, { error: 'Confirm that you have read the form' }) }), req.body);
  const s = await byToken(req.params.token as string);
  const ch = await db.one<any>(
    `SELECT * FROM otp_challenges WHERE destination = $1 AND purpose LIKE $2 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [`esign:${s.id}`, `ESIGN_${b.method}%`],
  );
  if (!ch) throw unauthorized('The code has expired. Ask for a new one.');
  if (ch.attempts >= 5) throw unauthorized('Too many wrong attempts. Ask for a new code.');
  if (ch.code_hash !== peppered(`${s.id}:${b.method}:${b.code}`)) {
    await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [ch.id]);
    throw unauthorized('Incorrect code');
  }
  await db.query('UPDATE otp_challenges SET consumed_at = now() WHERE id = $1', [ch.id]);
  const last4 = b.method === 'AADHAAR_ESIGN' ? String(ch.purpose).split(':')[1] ?? null : null;
  const actor = { userId: null, orgId: null, ip: req.ip ?? null };
  const requestId = await recordSignature(s.id, { method: b.method, ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null, aadhaarLast4: last4, attestSigner: `family:${s.id}` });
  await audit(actor, 'esign.signed', 'esign_request', requestId, { kind: 'FAMILY', method: b.method });
  await completeIfDone(actor, requestId);
  res.json({ signed: true });
});

esignRouter.post('/public/:token/decline', strict, async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().min(3).max(300) }), req.body);
  const s = await byToken(req.params.token as string);
  await declineSignature({ userId: null, orgId: null, ip: req.ip ?? null }, s.id, reason);
  res.json({ declined: true });
});

/** The family keeps a copy of what they signed (available once everyone has signed). */
esignRouter.get('/public/:token/copy.pdf', strict, async (req, res) => {
  const token = req.params.token as string;
  const s = await byToken(token);
  if (s.req_status !== 'COMPLETED' || !s.document_id) throw notFound('The signed copy is ready once everyone has signed');
  const d = await db.one<any>('SELECT storage_key, filename FROM documents WHERE id = $1', [s.document_id]);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${d.filename}"`);
  fs.createReadStream(path.join(config.storageDir, path.basename(d.storage_key))).pipe(res);
});
