import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { boot, H, minimalPdf, type Ctx } from './helpers.js';
import { currentStep, totpAt } from '../src/auth/totp.js';

// 1 MB upload cap for this file so the oversize test stays fast (read when config loads in boot()).
process.env.MAX_UPLOAD_MB = '1';

let c: Ctx;
let chennaiCaseId: string;
beforeAll(async () => {
  c = await boot();
  chennaiCaseId = (await c.one<{ id: string }>(`SELECT dc.id FROM donor_cases dc JOIN organizations o ON o.id = dc.hospital_id WHERE o.short_code = 'CCMH' AND dc.stage = 'ALLOCATION'`)).id;
}, 180_000);
afterAll(async () => {
  await c.db.close();
});

describe('HTTP hardening', () => {
  it('sends security headers and hides the framework', async () => {
    const r = await request(c.app).get('/api/health');
    expect(r.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(r.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(r.headers['content-security-policy']).toMatch(/object-src 'none'/);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['referrer-policy']).toBeDefined();
  });
  it('marks API responses as non-cacheable', async () => {
    const r = await request(c.app).get('/api/health');
    expect(r.headers['cache-control']).toBe('no-store');
  });
  it('requires the anti-CSRF header on every mutation', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    const r = await agent.post(`/api/cases/${chennaiCaseId}/messages`).send({ body: 'hello' });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/CSRF/);
  });
  it('rejects CORS preflight from unknown origins and allows configured ones', async () => {
    const bad = await request(c.app).options('/api/cases').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(bad.status).toBe(403);
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const good = await request(c.app).options('/api/cases').set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'POST');
    expect(good.status).toBe(204);
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(good.headers['access-control-allow-credentials']).toBe('true');
  });
  it('returns 404 JSON for unknown API endpoints', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    const r = await agent.get('/api/does-not-exist');
    expect(r.status).toBe(404);
    expect(r.headers['content-type']).toMatch(/json/);
  });
});

describe('injection', () => {
  it('treats SQL injection payloads in filters as plain text', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    for (const q of [`search=' OR '1'='1`, `search=%'; DROP TABLE users; --`, `organ=KIDNEY' OR '1'='1`, `status=ACTIVE' OR 1=1 --`]) {
      const r = await agent.get(`/api/recipients?${q}`);
      expect(r.status, q).toBe(200);
      expect(r.body.length, q).toBe(0);
    }
    expect((await c.one<{ n: number }>('SELECT count(*)::int AS n FROM users')).n).toBeGreaterThan(10);
  });
  it('never returns 500 for injection in login, audit filters or path ids', async () => {
    const login = await request(c.app).post('/api/auth/staff/login').set(H).send({ email: `admin@demo.in' OR '1'='1`, password: `' OR '1'='1` });
    expect([400, 401]).toContain(login.status);
    const sotto = await c.login('sotto@demo.in');
    const audit = await sotto.get(`/api/audit?action=${encodeURIComponent("x'; DELETE FROM audit_log; --")}`);
    expect(audit.status).toBe(200);
    expect(audit.body).toEqual([]);
    const ids = [`abc'`, `1 OR 1=1`, `00000000-0000-0000-0000-000000000000' --`];
    for (const id of ids) {
      const r = await sotto.get(`/api/cases/${encodeURIComponent(id)}`);
      expect(r.status, id).toBeLessThan(500);
      expect([400, 404]).toContain(r.status);
    }
    expect((await c.one<{ n: number }>('SELECT count(*)::int AS n FROM audit_log')).n).toBeGreaterThan(0);
  });
  it('stores script payloads as inert text and only ever answers JSON', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    const evil = `<img src=x onerror="alert(document.cookie)"><script>alert(1)</script>`;
    const r = await agent.post('/api/recipients').set(H).send({ organ: 'KIDNEY', name: evil, sex: 'M', dob: '1980-01-01', bloodGroup: 'B+' });
    expect(r.status).toBe(201);
    const g = await agent.get(`/api/recipients/${r.body.id}`);
    expect(g.headers['content-type']).toMatch(/application\/json/);
    expect(g.body.name).toBe(evil);
  });
});

describe('documents', () => {
  it('rejects files whose content is not PDF, PNG or JPEG, whatever the extension', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    for (const [buf, name] of [[Buffer.from('<html><script>alert(1)</script></html>'), 'scan.pdf'], [Buffer.from('MZ\x90\x00 fake exe'), 'form.png'], [Buffer.from('GIF89a'), 'x.jpg']] as const) {
      const r = await agent.post('/api/documents').set(H).field('entityType', 'donor_case').field('entityId', chennaiCaseId).field('docType', 'OTHER').attach('file', buf, name);
      expect(r.status, name).toBe(400);
    }
  });
  it('rejects uploads over the size limit with 413', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    const big = Buffer.concat([minimalPdf(), Buffer.alloc(1.5 * 1024 * 1024, 0x20)]);
    const r = await agent.post('/api/documents').set(H).field('entityType', 'donor_case').field('entityId', chennaiCaseId).field('docType', 'OTHER').attach('file', big, 'big.pdf');
    expect(r.status).toBe(413);
  });
  it('withholds a stored file that was tampered with, and audits it', async () => {
    const agent = await c.login('coord.chennai@demo.in');
    const up = await agent.post('/api/documents').set(H).field('entityType', 'donor_case').field('entityId', chennaiCaseId).field('docType', 'OTHER').attach('file', minimalPdf('original'), 'a.pdf');
    expect(up.status).toBe(201);
    const ok = await agent.get(`/api/documents/${up.body.id}/download`);
    expect(ok.status).toBe(200);
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    const row = await c.one<{ storage_key: string }>('SELECT storage_key FROM documents WHERE id = $1', [up.body.id]);
    fs.writeFileSync(path.join(c.config.storageDir, row.storage_key), minimalPdf('forged'));
    const bad = await agent.get(`/api/documents/${up.body.id}/download`);
    expect(bad.status).toBe(409);
    const a = await c.one(`SELECT 1 AS x FROM audit_log WHERE action = 'document.integrity_failure' AND data->>'documentId' = $1`, [up.body.id]);
    expect(a).toBeTruthy();
  });
});

describe('credentials and sessions', () => {
  it('enforces the password policy when accepting an invitation', async () => {
    const admin = await c.login('admin.chennai@demo.in');
    const inv = await admin.post('/api/staff/invite').set(H).send({ email: 'new.nurse@demo.in', name: 'New Nurse', roles: ['TRANSPLANT_COORDINATOR'] });
    expect(inv.status).toBe(201);
    const token = inv.body.inviteUrl.split('/invite/')[1];
    for (const weak of ['short1A', 'alllowercase1234', 'ALLUPPERCASE1234', 'NoDigitsHereAtAll']) {
      const r = await request(c.app).post('/api/auth/invite/accept').set(H).send({ token, password: weak });
      expect(r.status, weak).toBe(400);
    }
    const ok = await request(c.app).post('/api/auth/invite/accept').set(H).send({ token, password: 'Strong#Passw0rd2026' });
    expect(ok.status).toBe(200);
    const again = await request(c.app).post('/api/auth/invite/accept').set(H).send({ token, password: 'Strong#Passw0rd2026' });
    expect(again.status).toBe(404); // single use
  });
  it('invalidates an OTP after five wrong guesses', async () => {
    const agent = request.agent(c.app);
    const otp = await agent.post('/api/auth/citizen/otp').set(H).send({ phone: '9000022222' });
    const wrong = otp.body.devCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await agent.post('/api/auth/citizen/verify').set(H).send({ phone: '9000022222', code: wrong })).status).toBe(401);
    const r = await agent.post('/api/auth/citizen/verify').set(H).send({ phone: '9000022222', code: otp.body.devCode });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toMatch(/Too many/);
  });
  it('rate limits OTP requests per number', async () => {
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await request(c.app).post('/api/auth/citizen/otp').set(H).send({ phone: '9000033333' })).status);
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes[5]).toBe(429);
  });
  it('stores OTPs only as keyed hashes', async () => {
    const r = await request(c.app).post('/api/auth/citizen/otp').set(H).send({ phone: '9000044444' });
    const row = await c.one<{ code_hash: string }>(`SELECT code_hash FROM otp_challenges WHERE destination = '9000044444' ORDER BY created_at DESC LIMIT 1`);
    expect(row.code_hash).not.toContain(r.body.devCode);
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('cannot reuse a session cookie after logout', async () => {
    const r = await request(c.app).post('/api/auth/staff/login').set(H).send({ email: 'surgeon.vellore@demo.in', password: 'Demo@Organ2026' });
    const cookie = (r.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect((await request(c.app).get('/api/recipients').set('Cookie', cookie)).status).toBe(200);
    await request(c.app).post('/api/auth/logout').set(H).set('Cookie', cookie);
    expect((await request(c.app).get('/api/recipients').set('Cookie', cookie)).status).toBe(401);
  });
  it('ends idle sessions after the idle timeout', async () => {
    const agent = await c.login('coord.vellore@demo.in');
    expect((await agent.get('/api/recipients')).status).toBe(200);
    await c.db.query(`UPDATE sessions SET last_seen_at = now() - interval '2 hours' WHERE user_id = (SELECT id FROM users WHERE email = 'coord.vellore@demo.in') AND revoked_at IS NULL`);
    expect((await agent.get('/api/recipients')).status).toBe(401);
    const s = await c.one<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = 'coord.vellore@demo.in') AND revoked_at IS NOT NULL`);
    expect(s.n).toBeGreaterThan(0);
  });
  it('requires the authenticator code after MFA enrolment and blocks code replay', async () => {
    const agent = await c.login('lab.kovai@demo.in');
    const start = await agent.post('/api/auth/mfa/enroll/start').set(H).send({});
    expect(start.status).toBe(200);
    const secret: string = start.body.secret;
    const step = currentStep();
    const code = totpAt(secret, step);
    expect((await agent.post('/api/auth/mfa/enroll/confirm').set(H).send({ code })).status).toBe(200);
    const enc = await c.one<{ mfa_secret_enc: string }>(`SELECT mfa_secret_enc FROM users WHERE email = 'lab.kovai@demo.in'`);
    expect(enc.mfa_secret_enc).not.toContain(secret); // encrypted at rest
    await agent.post('/api/auth/logout').set(H);

    const second = request.agent(c.app);
    const l = await second.post('/api/auth/staff/login').set(H).send({ email: 'lab.kovai@demo.in', password: 'Demo@Organ2026' });
    expect(l.body.mfaRequired).toBe(true);
    const blocked = await second.get('/api/recipients');
    expect(blocked.status).toBe(401);
    expect(blocked.body.error.message).toMatch(/MFA/);
    expect((await second.post('/api/auth/staff/mfa').set(H).send({ code })).status).toBe(401); // replay
    expect((await second.post('/api/auth/staff/mfa').set(H).send({ code: '123456' === totpAt(secret, step + 1) ? '654321' : '123456' })).status).toBe(401);
    expect((await second.post('/api/auth/staff/mfa').set(H).send({ code: totpAt(secret, step + 1) })).status).toBe(200);
    expect((await second.get('/api/recipients')).status).toBe(200);
  });
});

describe('data minimisation', () => {
  it('never stores a full Aadhaar number', async () => {
    const citizen = request.agent(c.app);
    const otp = await citizen.post('/api/auth/citizen/otp').set(H).send({ phone: '9000055555' });
    await citizen.post('/api/auth/citizen/verify').set(H).send({ phone: '9000055555', code: otp.body.devCode, name: 'Kyc Tester' });
    const k = await citizen.post('/api/auth/citizen/kyc').set(H).send({ name: 'Kyc Tester', dob: '1990-02-02', sex: 'F', aadhaar: '456789012341', consent: true });
    expect(k.status).toBe(200);
    expect(k.body.user.aadhaar_last4).toBe('2341');
    const coord = await c.login('coord.chennai@demo.in');
    const recip = await c.one<{ id: string }>(`SELECT r.id FROM recipients r JOIN organizations o ON o.id = r.hospital_id WHERE o.short_code = 'CCMH' AND r.organ = 'KIDNEY' AND r.status = 'ACTIVE' LIMIT 1`);
    const p = await coord.post('/api/living/pairs').set(H).send({ recipientId: recip.id, donorName: 'Aadhaar Check', donorDob: '1985-01-01', donorSex: 'M', donorBloodGroup: 'O+', donorAadhaar: '567890123458', relationship: 'BROTHER' });
    expect(p.status).toBe(201);
    for (const [table, value] of [['users', '456789012341'], ['audit_log', '456789012341'], ['living_pairs', '567890123458'], ['audit_log', '567890123458']]) {
      const n = await c.one<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} t WHERE row_to_json(t)::text LIKE $1`, [`%${value}%`]);
      expect(n.n, `${table} contains ${value}`).toBe(0);
    }
  });
  it('rejects Aadhaar numbers that fail the Verhoeff checksum', async () => {
    const citizen = request.agent(c.app);
    const otp = await citizen.post('/api/auth/citizen/otp').set(H).send({ phone: '9000066666' });
    await citizen.post('/api/auth/citizen/verify').set(H).send({ phone: '9000066666', code: otp.body.devCode });
    const r = await citizen.post('/api/auth/citizen/kyc').set(H).send({ name: 'Bad Checksum', dob: '1990-02-02', sex: 'F', aadhaar: '456789012342', consent: true });
    expect(r.status).toBe(400);
  });
});

describe('audit chain', () => {
  it('detects a deleted entry, not only an edited one', async () => {
    const sotto = await c.login('sotto@demo.in');
    expect((await sotto.get('/api/audit/verify')).body.ok).toBe(true);
    await c.db.query(`DELETE FROM audit_log WHERE seq = (SELECT min(seq) + 3 FROM audit_log)`);
    const r = (await sotto.get('/api/audit/verify')).body;
    expect(r.ok).toBe(false);
    expect(r.brokenAt).toBeGreaterThan(0);
  });
});
