import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

/**
 * API integration tests against an in-memory PostgreSQL (PGlite) seeded with demo data.
 * Covers authentication, authorisation boundaries, the four-eyes rules and audit integrity.
 */
let app: Express;
let db: typeof import('../src/db/index.js').db;
const H = { 'X-Requested-With': 'peer-organ-web' };

async function login(email: string) {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/staff/login').set(H).send({ email, password: 'Demo@Organ2026' });
  expect(r.status).toBe(200);
  return agent;
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  const dbm = await import('../src/db/index.js');
  await dbm.initDb({ memory: true });
  db = dbm.db;
  await (await import('../src/db/migrate.js')).migrate(false);
  await (await import('../src/db/seed-data.js')).seedIfEmpty();
  app = (await import('../src/app.js')).createApp();
}, 120_000);

afterAll(async () => {
  await db.close();
});

describe('authentication', () => {
  it('rejects wrong passwords and locks after 5 failures', async () => {
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/staff/login').set(H).send({ email: 'coord.trichy@demo.in', password: 'wrong' });
    const r = await request(app).post('/api/auth/staff/login').set(H).send({ email: 'coord.trichy@demo.in', password: 'Demo@Organ2026' });
    expect(r.status).toBe(423);
  });
  it('requires the anti-CSRF header on mutations', async () => {
    const r = await request(app).post('/api/auth/staff/login').send({ email: 'x@y.z', password: 'x' });
    expect(r.status).toBe(403);
  });
  it('citizen OTP flow creates a session', async () => {
    const agent = request.agent(app);
    const otp = await agent.post('/api/auth/citizen/otp').set(H).send({ phone: '9000011111' });
    expect(otp.body.devCode).toMatch(/^\d{6}$/);
    const bad = await agent.post('/api/auth/citizen/verify').set(H).send({ phone: '9000011111', code: otp.body.devCode === '000000' ? '111111' : '000000' });
    expect(bad.status).toBe(401);
    const ok = await agent.post('/api/auth/citizen/verify').set(H).send({ phone: '9000011111', code: otp.body.devCode, name: 'Test' });
    expect(ok.status).toBe(200);
    expect((await agent.get('/api/auth/me')).body.user.kind).toBe('CITIZEN');
    expect((await agent.get('/api/recipients')).status).toBe(403);
  });
});

describe('authorisation boundaries', () => {
  it('hospitals cannot read each other’s donor cases', async () => {
    const chennai = await login('coord.chennai@demo.in');
    const cases = (await chennai.get('/api/cases')).body;
    const own = cases.find((c: any) => c.hospital_name.includes('Chennai'));
    const kovai = await login('coord.kovai@demo.in');
    expect((await kovai.get(`/api/cases/${own.id}`)).status).toBe(403);
  });
  it('break-glass grants temporary, audited access', async () => {
    const chennai = await login('coord.chennai@demo.in');
    const own = (await chennai.get('/api/cases')).body.find((c: any) => c.hospital_name.includes('Chennai'));
    const kovai = await login('surgeon.kovai@demo.in');
    const g = await kovai.post('/api/break-glass').set(H).send({ entityType: 'donor_case', entityId: own.id, reason: 'Emergency clinical review of shared donor for patient safety' });
    expect(g.status).toBe(201);
    expect((await kovai.get(`/api/cases/${own.id}`)).status).toBe(200);
  });
  it('only SOTTO can approve hospitals', async () => {
    const admin = await login('admin.chennai@demo.in');
    const orgs = await (await login('sotto@demo.in')).get('/api/orgs');
    const pending = orgs.body.find((o: any) => o.status === 'PENDING');
    expect((await admin.post(`/api/orgs/${pending.id}/decision`).set(H).send({ decision: 'APPROVE' })).status).toBe(403);
    const r = await (await login('sotto@demo.in')).post(`/api/orgs/${pending.id}/decision`).set(H).send({ decision: 'APPROVE' });
    expect(r.status).toBe(200);
    expect(r.body.inviteUrl).toMatch(/\/invite\//);
  });
});

describe('two-person rule', () => {
  it('policy activation needs a different officer', async () => {
    const s1 = await login('sotto@demo.in');
    const active = (await s1.get('/api/policy/active')).body;
    const created = await s1.post('/api/policy').set(H).send({ config: { ...active.config, aiEnabled: false }, notes: 'Disable AI pending registry validation' });
    expect(created.status).toBe(201);
    expect((await s1.post(`/api/approvals/${created.body.approval.id}/decide`).set(H).send({ approve: true })).status).toBe(403);
    const s2 = await login('sotto2@demo.in');
    expect((await s2.post(`/api/approvals/${created.body.approval.id}/decide`).set(H).send({ approve: true })).status).toBe(200);
    expect((await s1.get('/api/policy/active')).body.config.aiEnabled).toBe(false);
  });
  it('documents must be verified by someone other than the uploader', async () => {
    const c = await login('coord.chennai@demo.in');
    const own = (await c.get('/api/cases')).body.find((x: any) => x.hospital_name.includes('Chennai'));
    const pdf = Buffer.from('%PDF-1.4\n%test\n%%EOF');
    const up = await c.post('/api/documents').set(H).field('entityType', 'donor_case').field('entityId', own.id).field('docType', 'OTHER').attach('file', pdf, 'x.pdf');
    expect(up.status).toBe(201);
    expect((await c.post(`/api/documents/${up.body.id}/verify`).set(H).send({ approve: true })).status).toBe(403);
    const c2 = await login('coord2.chennai@demo.in');
    expect((await c2.post(`/api/documents/${up.body.id}/verify`).set(H).send({ approve: true })).status).toBe(200);
  });
  it('rejects disguised file types', async () => {
    const c = await login('coord.chennai@demo.in');
    const own = (await c.get('/api/cases')).body.find((x: any) => x.hospital_name.includes('Chennai'));
    const up = await c.post('/api/documents').set(H).field('entityType', 'donor_case').field('entityId', own.id).field('docType', 'OTHER').attach('file', Buffer.from('<script>alert(1)</script>'), 'evil.pdf');
    expect(up.status).toBe(400);
  });
});

describe('demo sign-in and citizen dashboards', () => {
  it('demo login works only for seeded demo accounts', async () => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/demo-login').set(H).send({ email: 'not-a-demo@example.com' })).status).toBe(404);
    const r = await agent.post('/api/auth/demo-login').set(H).send({ email: 'coord.kovai@demo.in' });
    expect(r.status).toBe(200);
    expect(r.body.user.roles).toContain('TRANSPLANT_COORDINATOR');
  });

  it('a donor family only sees what the hospital published, never drafts', async () => {
    const fam = request.agent(app);
    await fam.post('/api/auth/demo-login').set(H).send({ phone: '9876500003' });
    const ov = (await fam.get('/api/patient/overview')).body;
    expect(ov.roles).toContain('DONOR_FAMILY');
    const f = ov.family[0];
    expect(f.updates.length).toBeGreaterThan(0);
    expect(f.letters.length).toBe(1);
    const before = f.updates.length;
    // A system draft for the same family must stay invisible until a coordinator publishes it
    await db.query(`INSERT INTO citizen_updates(audience, entity_id, hospital_id, kind, title, body, trigger) SELECT 'DONOR_FAMILY', id, hospital_id, 'INFO', 'Draft only', 'Not yet approved by the hospital', 'test' FROM donor_cases WHERE id = $1`, [f.id]);
    expect((await fam.get('/api/patient/overview')).body.family[0].updates.length).toBe(before);
    const coord = await login('coord.kovai@demo.in');
    const drafts = (await coord.get('/api/updates?status=DRAFT')).body;
    const d = drafts.find((x: any) => x.title === 'Draft only');
    expect((await coord.post(`/api/updates/${d.id}/publish`).set(H).send({})).status).toBe(200);
    expect((await fam.get('/api/patient/overview')).body.family[0].updates.length).toBe(before + 1);
    // Another hospital cannot publish or see it
    const other = await login('coord.chennai@demo.in');
    expect((await other.get('/api/updates')).body.some((x: any) => x.id === d.id)).toBe(false);
  });

  it('a living donor sees their journey without the other exchange families', async () => {
    const ld = request.agent(app);
    await ld.post('/api/auth/demo-login').set(H).send({ phone: '9876500002' });
    const ov = (await ld.get('/api/patient/overview')).body;
    expect(ov.roles).toContain('LIVING_DONOR');
    const json = JSON.stringify(ov.living);
    expect(json).not.toMatch(/recipient_id|donor_hla|aadhaar|unacceptable/);
    expect(ov.living[0].journey.length).toBeGreaterThan(3);
  });
});

describe('AI insights', () => {
  it('returns pros, cons and considerations for a pair', async () => {
    const c = await login('coord.chennai@demo.in');
    const r = await c.post('/api/compat/check').set(H).send({
      organ: 'KIDNEY', citHours: 30,
      donor: { age: 65, sex: 'M', bloodGroup: 'O+', hla: { A: ['A2', 'A24'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }, creatinine: 1.9, hypertension: true },
      recipient: { age: 25, sex: 'F', bloodGroup: 'O+', hla: { A: ['A2', 'A24'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }, dialysisYears: 6 },
    });
    expect(r.status).toBe(200);
    const kinds = new Set(r.body.insights.map((i: any) => i.kind));
    expect(kinds.has('pro') && kinds.has('con') && kinds.has('consider')).toBe(true);
    const titles = r.body.insights.map((i: any) => i.title).join(' | ');
    expect(titles).toMatch(/No HLA-DR mismatch/);
    expect(titles).toMatch(/Expanded-criteria/);
    expect(titles).toMatch(/age gap/);
  });
});

describe('audit log', () => {
  it('verifies, and detects tampering', async () => {
    const s = await login('sotto@demo.in');
    expect((await s.get('/api/audit/verify')).body.ok).toBe(true);
    await db.query(`UPDATE audit_log SET data = '{"tampered":true}' WHERE seq = (SELECT min(seq) + 1 FROM audit_log)`);
    const r = (await s.get('/api/audit/verify')).body;
    expect(r.ok).toBe(false);
    expect(r.brokenAt).toBeGreaterThan(0);
  });
});
