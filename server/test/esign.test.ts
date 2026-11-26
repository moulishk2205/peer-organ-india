import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { boot, H, PW, type Ctx } from './helpers.js';
import { sha256 } from '../src/lib/crypto.js';
import { stableStringify } from '../src/audit/audit.js';

const tokenOf = (link: string) => link.split('/sign/')[1];

describe('online signatures: Form 10 (Board) and Form 8 (family)', () => {
  let ctx: Ctx;
  let caseId: string;
  let coord: ReturnType<typeof request.agent>;
  beforeAll(async () => {
    ctx = await boot();
    caseId = (await ctx.one<any>(`SELECT id FROM donor_cases WHERE patient_ref = 'MRD-466120'`)).id;
    coord = await ctx.login('coord.chennai@demo.in');
  }, 180_000);

  const requests = async (agent = coord) => (await agent.get(`/api/esign/cases/${caseId}`).set(H)).body as any[];
  const form = async (f: string, agent = coord) => (await requests(agent)).find((r) => r.form === f && ['PENDING', 'COMPLETED'].includes(r.status));

  it('the demo case has Form 10 half signed and Form 8 waiting', async () => {
    const f10 = await form('FORM_10');
    expect(f10.status).toBe('PENDING');
    expect(f10.signatures.filter((s: any) => s.status === 'SIGNED')).toHaveLength(2);
    expect(f10.signatures.map((s: any) => s.position)).toEqual(['inCharge', 'nominated', 'neuro', 'treating']);
    const f8 = await form('FORM_8');
    expect(f8.signatures.map((s: any) => s.signer_kind)).toEqual(['FAMILY', 'WITNESS']);
    expect(f8.signatures[0].phone).toBe('••••••2345');
    expect(JSON.stringify(f8)).not.toMatch(/token_hash/);
  });

  it('the signed content is frozen: the stored hash is the hash of the snapshot', async () => {
    const r = await ctx.one<any>(`SELECT payload, payload_hash FROM esign_requests WHERE case_id = $1 AND form = 'FORM_10'`, [caseId]);
    expect(sha256(stableStringify(r.payload))).toBe(r.payload_hash);
    expect(r.payload.board.map((b: any) => b.designation)[2]).toMatch(/Neurologist/);
  });

  it('Board members sign only their own line, re-confirming with their password', async () => {
    const neuro = await ctx.login('neuro.chennai@demo.in');
    const f10 = await form('FORM_10', neuro);
    const mine = f10.signatures.find((s: any) => s.mine);
    const other = f10.signatures.find((s: any) => s.position === 'treating');
    expect((await neuro.post(`/api/esign/signatures/${other.id}/sign`).set(H).send({ password: PW, agree: true })).status).toBe(403);
    expect((await neuro.post(`/api/esign/signatures/${mine.id}/sign`).set(H).send({ password: 'wrong-password', agree: true })).status).toBe(401);
    expect((await neuro.post(`/api/esign/signatures/${mine.id}/sign`).set(H).send({ password: PW })).status).toBe(400);
    const ok = await neuro.post(`/api/esign/signatures/${mine.id}/sign`).set(H).send({ password: PW, agree: true });
    expect(ok.status).toBe(200);
    expect((await neuro.post(`/api/esign/signatures/${mine.id}/sign`).set(H).send({ password: PW, agree: true })).status).toBe(409);
  });

  it('the last Board signature files the signed Form 10 on the case', async () => {
    const icu = await ctx.login('icu.chennai@demo.in');
    const mine = (await form('FORM_10', icu)).signatures.find((s: any) => s.mine);
    await icu.post(`/api/esign/signatures/${mine.id}/sign`).set(H).send({ password: PW, agree: true });
    const f10 = await form('FORM_10');
    expect(f10.status).toBe('COMPLETED');
    const doc = await ctx.one<any>(`SELECT * FROM documents WHERE id = $1`, [f10.document_id]);
    expect(doc.doc_type).toBe('FORM_10_BRAIN_STEM_DEATH');
    expect(doc.signature.signers).toHaveLength(4);
    expect(doc.signature.payloadHash).toBe(f10.payload_hash);
    const pdf = await coord.get(`/api/documents/${doc.id}/download`).set(H).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await coord.post(`/api/esign/cases/${caseId}/form10`).set(H).send({})).status).toBe(409);
  });

  it('the family signs Form 8 from their link with a mobile OTP; the coordinator witnesses', async () => {
    const f8 = await form('FORM_8');
    const resend = await coord.post(`/api/esign/requests/${f8.id}/resend`).set(H).send({});
    const token = tokenOf(resend.body.devLink);
    const pub = request(ctx.app);
    const view = (await pub.get(`/api/esign/public/${token}`).set(H)).body;
    expect(view).toMatchObject({ form: 'FORM_8', status: 'PENDING', phone: '••••••2345' });
    expect(view.consenter.relationship).toBe('Mother');
    expect(view.organs).toContain('KIDNEY');
    const otp = (await pub.post(`/api/esign/public/${token}/otp`).set(H).send({ method: 'MOBILE_OTP' })).body;
    expect((await pub.post(`/api/esign/public/${token}/sign`).set(H).send({ method: 'MOBILE_OTP', code: '000000', agree: true })).status).toBe(401);
    expect((await pub.post(`/api/esign/public/${token}/sign`).set(H).send({ method: 'MOBILE_OTP', code: otp.devCode, agree: true })).status).toBe(200);
    expect((await pub.get(`/api/esign/public/${token}/copy.pdf`).set(H)).status).toBe(404); // witness still to sign
    const witness = (await form('FORM_8')).signatures.find((s: any) => s.mine);
    await coord.post(`/api/esign/signatures/${witness.id}/sign`).set(H).send({ password: PW, agree: true });
    expect((await form('FORM_8')).status).toBe('COMPLETED');
    const copy = await pub.get(`/api/esign/public/${token}/copy.pdf`).set(H).buffer(true);
    expect(copy.status).toBe(200);
    expect((await pub.post(`/api/esign/public/${token}/otp`).set(H).send({ method: 'MOBILE_OTP' })).status).toBe(409);
  });

  it('Aadhaar eSign records only the last four digits; a decline closes the request', async () => {
    // Give another case a consent phone and send its Form 8
    const other = await ctx.one<any>(`SELECT id FROM donor_cases WHERE patient_ref = 'MRD-458812'`);
    await ctx.db.query(`UPDATE donor_cases SET family = family || '{"consenterPhone":"9843099999"}'::jsonb WHERE id = $1`, [other.id]);
    const start = await coord.post(`/api/esign/cases/${other.id}/form8`).set(H).send({});
    expect(start.status).toBe(201);
    const token = tokenOf(start.body.devLink);
    const pub = request(ctx.app);
    expect((await pub.post(`/api/esign/public/${token}/otp`).set(H).send({ method: 'AADHAAR_ESIGN', aadhaar: '123412341234' })).status).toBe(400);
    const otp = (await pub.post(`/api/esign/public/${token}/otp`).set(H).send({ method: 'AADHAAR_ESIGN', aadhaar: '567890123458' })).body;
    expect((await pub.post(`/api/esign/public/${token}/sign`).set(H).send({ method: 'AADHAAR_ESIGN', code: otp.devCode, agree: true })).status).toBe(200);
    const sig = await ctx.one<any>(`SELECT s.method, s.aadhaar_last4, s.attestation FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE r.case_id = $1 AND s.signer_kind = 'FAMILY'`, [other.id]);
    expect(sig).toMatchObject({ method: 'AADHAAR_ESIGN', aadhaar_last4: '3458' });
    expect(JSON.stringify(sig)).not.toContain('567890123458');
    // The witness declines instead of signing
    const witness = (await (await coord.get(`/api/esign/cases/${other.id}`).set(H)).body.find((r: any) => r.form === 'FORM_8')).signatures.find((s: any) => s.mine);
    expect((await coord.post(`/api/esign/signatures/${witness.id}/decline`).set(H).send({ reason: 'Consent form lists the wrong relationship' })).status).toBe(200);
    const after = (await coord.get(`/api/esign/cases/${other.id}`).set(H)).body.find((r: any) => r.form === 'FORM_8');
    expect(after.status).toBe('DECLINED');
    expect(after.closed_reason).toMatch(/wrong relationship/);
  });

  it('expired links stop working; other hospitals cannot see the requests', async () => {
    const other = await ctx.one<any>(`SELECT id FROM donor_cases WHERE patient_ref = 'MRD-458812'`);
    const start = await coord.post(`/api/esign/cases/${other.id}/form8`).set(H).send({});
    const token = tokenOf(start.body.devLink);
    await ctx.db.query(`UPDATE esign_requests SET expires_at = now() - interval '1 minute' WHERE case_id = $1 AND status = 'PENDING'`, [other.id]);
    const { expireSignatureRequests } = await import('../src/esign/service.js');
    expect(await expireSignatureRequests()).toBeGreaterThanOrEqual(1);
    expect((await request(ctx.app).get(`/api/esign/public/${token}`).set(H)).status).toBe(404);
    const kovai = await ctx.login('coord.kovai@demo.in');
    expect((await kovai.get(`/api/esign/cases/${caseId}`).set(H)).status).toBe(403);
    expect((await request(ctx.app).get(`/api/esign/public/not-a-real-token-at-all-xx`).set(H)).status).toBe(404);
  });
});
