import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { boot, H, userIn, type Ctx } from './helpers.js';

/**
 * Authorisation matrix: every router is checked against roles that must NOT reach it, plus
 * object-level checks (hospital isolation, IDOR between citizens, partner de-identification).
 */
let c: Ctx;
const ids: Record<string, string> = {};
beforeAll(async () => {
  c = await boot();
  const q = async (k: string, sql: string, p: unknown[] = []) => (ids[k] = (await c.one<{ id: string }>(sql, p)).id);
  await q('chennaiCase', `SELECT dc.id FROM donor_cases dc JOIN organizations o ON o.id = dc.hospital_id WHERE o.short_code = 'CCMH' AND dc.stage = 'ALLOCATION'`);
  await q('salemCase', `SELECT dc.id FROM donor_cases dc JOIN organizations o ON o.id = dc.hospital_id WHERE o.short_code = 'SSCH' AND dc.stage = 'BRAIN_DEATH_TESTING'`);
  await q('chennaiKidney', `SELECT id FROM case_organs WHERE case_id = $1 AND organ = 'KIDNEY' AND status = 'AVAILABLE' ORDER BY laterality LIMIT 1`, [ids.chennaiCase]);
  await q('kovai', `SELECT id FROM organizations WHERE short_code = 'KMI'`);
  await q('salem', `SELECT id FROM organizations WHERE short_code = 'SSCH'`);
  await q('pendingOrg', `SELECT id FROM organizations WHERE status = 'PENDING' LIMIT 1`);
  await q('kovaiUser', `SELECT u.id FROM users u JOIN organizations o ON o.id = u.org_id WHERE o.short_code = 'KMI' LIMIT 1`);
  await q('chennaiRecipient', `SELECT r.id FROM recipients r JOIN organizations o ON o.id = r.hospital_id WHERE o.short_code = 'CCMH' AND r.phone IS NOT NULL AND r.status = 'ACTIVE' LIMIT 1`);
  await q('patientRecipient', `SELECT id FROM recipients WHERE phone = '9876500001' AND status = 'TRANSPLANTED'`);
  await q('chennaiDraft', `SELECT u.id FROM citizen_updates u JOIN organizations o ON o.id = u.hospital_id WHERE o.short_code = 'CCMH' AND u.status = 'DRAFT' LIMIT 1`);
  await q('pair', `SELECT id FROM living_pairs WHERE status = 'IN_EXCHANGE_POOL' LIMIT 1`);
}, 180_000);
afterAll(async () => {
  await c.db.close();
});

const STAFF_GETS = ['/api/cases', '/api/recipients', '/api/offers', '/api/staff', '/api/audit', '/api/updates', '/api/analytics/overview', '/api/analytics/workspace', '/api/living/pairs', '/api/logistics/board', '/api/compat/model-card', '/api/approvals', '/api/flags', '/api/break-glass', '/api/letters', '/api/orgs', '/api/policy/active', '/api/exchange/pool', '/api/custody/devices'];

describe('anonymous visitors', () => {
  it('can only reach public endpoints', async () => {
    for (const p of ['/api/health', '/api/public/stats', '/api/public/hospitals', '/api/public/policy', '/api/public/config', '/api/ai/status', '/api/auth/me']) {
      expect((await request(c.app).get(p)).status, p).toBe(200);
    }
    for (const p of [...STAFF_GETS, '/api/notifications', '/api/pledges/mine', '/api/patient/overview', '/api/events']) {
      expect((await request(c.app).get(p)).status, p).toBe(401);
    }
  });
});

describe('citizens', () => {
  it('are blocked from every staff API', async () => {
    const a = await c.citizen('9876543210');
    for (const p of STAFF_GETS) expect((await a.get(p)).status, p).toBe(403);
    const posts: [string, object][] = [
      ['/api/cases', { patientRef: 'x', age: 40, sex: 'M', causeOfDeath: 'test', gcs: 3 }],
      ['/api/recipients', {}],
      ['/api/exchange/run', {}],
      ['/api/compat/check', {}],
      ['/api/ai/match-review', { manual: {} }],
      [`/api/allocation/organs/${ids.chennaiKidney}/run`, {}],
      ['/api/staff/invite', {}],
      ['/api/break-glass', {}],
    ];
    for (const [p, b] of posts) expect((await a.post(p).set(H).send(b)).status, p).toBe(403);
    expect((await a.get('/api/notifications')).status).toBe(200);
  });
  it('cannot read or write another citizen’s records (IDOR)', async () => {
    const a = await c.citizen('9876543210');
    expect((await a.patch(`/api/patient/recipients/${ids.patientRecipient}/preferences`).set(H).send({ faith: 'Hindu' })).status).toBe(403);
    expect((await a.post('/api/patient/letters').set(H).send({ recipientId: ids.patientRecipient, body: 'This letter should never be accepted for someone else.' })).status).toBe(403);
    const ov = (await a.get('/api/patient/overview')).body;
    expect(ov.patient).toEqual([]);
    expect(ov.family).toEqual([]);
    expect(JSON.stringify(ov)).not.toContain(ids.patientRecipient);
    expect((await a.get('/api/patient/letters')).body).toEqual([]);
    const b = await c.citizen('9876500001');
    expect((await b.get('/api/pledges/mine')).body).toBeNull();
  });
  it('a living donor sees only their own pair and a donor family only their own case', async () => {
    const donor = await c.citizen('9876500002');
    const dov = (await donor.get('/api/patient/overview')).body;
    expect(dov.living).toHaveLength(1);
    expect(dov.family).toEqual([]);
    const fam = await c.citizen('9876500003');
    const fov = (await fam.get('/api/patient/overview')).body;
    expect(fov.family).toHaveLength(1);
    expect(fov.living).toEqual([]);
    expect(JSON.stringify(fov)).not.toMatch(/registry_id|recipient_id|donor_name/);
  });
});

describe('staff role boundaries', () => {
  const matrix: [string, 'get' | 'post' | 'patch', () => string, number][] = [
    ['icu.chennai@demo.in', 'post', () => `/api/allocation/organs/${ids.chennaiKidney}/run`, 403],
    ['icu.chennai@demo.in', 'get', () => '/api/audit', 403],
    ['icu.chennai@demo.in', 'post', () => '/api/policy', 403],
    ['icu.chennai@demo.in', 'get', () => '/api/updates', 403],
    ['admin.chennai@demo.in', 'post', () => `/api/orgs/${ids.pendingOrg}/decision`, 403],
    ['admin.chennai@demo.in', 'post', () => '/api/policy', 403],
    ['admin.chennai@demo.in', 'get', () => '/api/policy/versions', 403],
    ['admin.chennai@demo.in', 'post', () => '/api/exchange/run', 403],
    ['admin.chennai@demo.in', 'get', () => '/api/flags', 403],
    ['coord.chennai@demo.in', 'post', () => '/api/exchange/run', 403],
    ['coord.chennai@demo.in', 'post', () => `/api/allocation/organs/${ids.chennaiKidney}/override`, 403],
    ['coord.chennai@demo.in', 'get', () => `/api/staff?orgId=${ids.kovai}`, 403],
    ['coord.chennai@demo.in', 'patch', () => `/api/staff/${ids.kovaiUser}`, 403],
    ['coord.chennai@demo.in', 'post', () => '/api/living/hearings/00000000-0000-0000-0000-000000000000/decision', 403],
    ['coord.chennai@demo.in', 'get', () => '/api/pledges/mine', 403],
    ['coord.chennai@demo.in', 'get', () => '/api/patient/overview', 403],
    ['logistics.chennai@demo.in', 'post', () => '/api/recipients', 403],
    ['logistics.chennai@demo.in', 'post', () => `/api/cases/${ids.chennaiCase}/consent`, 403],
    ['logistics.chennai@demo.in', 'post', () => '/api/compat/check', 403],
    ['lab.chennai@demo.in', 'post', () => `/api/cases/${ids.chennaiCase}/close`, 403],
    ['committee1@demo.in', 'post', () => '/api/recipients', 403],
    ['surgeon.kovai@demo.in', 'get', () => `/api/cases/${ids.salemCase}`, 403],
    ['coord.kovai@demo.in', 'get', () => `/api/documents?entityType=donor_case&entityId=${ids.chennaiCase}`, 403],
    ['coord.kovai@demo.in', 'get', () => `/api/recipients/${ids.chennaiRecipient}`, 403],
    ['sotto@demo.in', 'get', () => `/api/cases/${ids.salemCase}`, 200],
    ['sotto@demo.in', 'get', () => '/api/policy/versions', 200],
  ];
  it.each(matrix)('%s %s → %i', async (email, method, path, expected) => {
    const agent = await c.login(email);
    const req = method === 'get' ? agent.get(path()) : (agent as any)[method](path()).set(H).send({});
    expect((await req).status).toBe(expected);
  });

  it('only the State can grant state level roles', async () => {
    const admin = await c.login('admin.chennai@demo.in');
    expect((await admin.post('/api/staff/invite').set(H).send({ email: 'x@demo.in', name: 'X Person', roles: ['SOTTO_OFFICER'] })).status).toBe(403);
    expect((await admin.post('/api/staff/invite').set(H).send({ email: 'y@demo.in', name: 'Y Person', roles: ['AUTH_COMMITTEE'] })).status).toBe(403);
  });

  it('an HLA lab records crossmatches only for its own hospital', async () => {
    const offer = await c.one<{ id: string; hospital_id: string }>(
      `SELECT f.id, f.hospital_id FROM offers f WHERE f.status = 'ACCEPTED' AND (f.crossmatch->>'required')::boolean
         AND EXISTS (SELECT 1 FROM users u WHERE u.org_id = f.hospital_id AND 'HLA_LAB' = ANY(u.roles) AND u.email LIKE '%@demo.in') LIMIT 1`,
    );
    await c.db.query(`UPDATE offers SET crossmatch = '{"required":true,"status":"PENDING"}' WHERE id = $1`, [offer.id]);
    const own = await userIn(c, offer.hospital_id, ['HLA_LAB']);
    const otherEmail = own === 'lab.chennai@demo.in' ? 'lab.kovai@demo.in' : 'lab.chennai@demo.in';
    const other = await c.login(otherEmail);
    expect((await other.post(`/api/offers/${offer.id}/crossmatch`).set(H).send({ result: 'NEGATIVE', method: 'FLOW' })).status).toBe(403);
    const ownAgent = await c.login(own);
    expect((await ownAgent.post(`/api/offers/${offer.id}/crossmatch`).set(H).send({ result: 'NEGATIVE', method: 'FLOW' })).status).toBe(200);
  });

  it('a coordinator cannot write to or publish for another hospital’s families', async () => {
    const kovai = await c.login('coord.kovai@demo.in');
    expect((await kovai.post('/api/updates').set(H).send({ audience: 'RECIPIENT', entityId: ids.chennaiRecipient, title: 'Hello there', body: 'Not your patient to message' })).status).toBe(403);
    expect((await kovai.post(`/api/updates/${ids.chennaiDraft}/publish`).set(H).send({})).status).toBe(403);
    expect((await kovai.post(`/api/updates/${ids.chennaiDraft}/discard`).set(H).send({})).status).toBe(403);
    const chennai = await c.login('coord.chennai@demo.in');
    expect((await chennai.post(`/api/updates/${ids.chennaiDraft}/publish`).set(H).send({})).status).toBe(200);
  });
});

describe('object level isolation', () => {
  it('partner hospitals see an offered case without identity, family or consent details', async () => {
    const chennai = await c.login('coord.chennai@demo.in');
    expect((await chennai.post(`/api/allocation/organs/${ids.chennaiKidney}/run`).set(H).send({})).status).toBe(200);
    const ccmh = (await c.one<{ id: string }>(`SELECT id FROM organizations WHERE short_code = 'CCMH'`)).id;
    // Decline offers made to the donor hospital itself until a partner hospital holds the offer.
    let offer: { id: string; hospital_id: string } | null = null;
    for (let i = 0; i < 6; i++) {
      offer = await c.one(`SELECT id, hospital_id FROM offers WHERE case_organ_id = $1 AND status = 'PENDING' LIMIT 1`, [ids.chennaiKidney]);
      if (!offer || offer.hospital_id !== ccmh) break;
      await chennai.post(`/api/offers/${offer.id}/respond`).set(H).send({ accept: false, code: 'OT_UNAVAILABLE' });
    }
    expect(offer && offer.hospital_id !== ccmh).toBe(true);
    const partner = await c.login(await userIn(c, offer!.hospital_id, ['TRANSPLANT_COORDINATOR']));
    const r = await partner.get(`/api/cases/${ids.chennaiCase}`);
    expect(r.status).toBe(200);
    expect(r.body.full).toBe(false);
    for (const k of ['donor_name', 'patient_ref', 'family', 'care_preferences', 'pledge_id']) expect(r.body, k).not.toHaveProperty(k);
    expect(JSON.stringify(r.body)).not.toContain('Suresh');
    // The partner sees only its own offers, never the full ranking.
    for (const o of r.body.organs) {
      expect(o.run).toBeNull();
      for (const f of o.offers) expect(f.hospital_id).toBe(offer!.hospital_id);
    }
    // Timeline (audit trail) stays with the donor hospital.
    expect((await partner.get(`/api/cases/${ids.chennaiCase}/timeline`)).status).toBe(403);
  });

  it('break glass access works, then expires', async () => {
    const surgeon = await c.login('surgeon.kovai@demo.in');
    expect((await surgeon.get(`/api/cases/${ids.salemCase}`)).status).toBe(403);
    expect((await surgeon.post('/api/break-glass').set(H).send({ entityType: 'donor_case', entityId: ids.salemCase, reason: 'too short' })).status).toBe(400);
    const g = await surgeon.post('/api/break-glass').set(H).send({ entityType: 'donor_case', entityId: ids.salemCase, reason: 'Patient transferred from Salem with an unstable condition; reviewing donor record' });
    expect(g.status).toBe(201);
    expect((await surgeon.get(`/api/cases/${ids.salemCase}`)).status).toBe(200);
    await c.db.query(`UPDATE break_glass SET expires_at = now() - interval '1 minute' WHERE id = $1`, [g.body.id]);
    expect((await surgeon.get(`/api/cases/${ids.salemCase}`)).status).toBe(403);
    const reviewer = await c.login('surgeon.kovai@demo.in');
    expect((await reviewer.post(`/api/break-glass/${g.body.id}/review`).set(H).send({ outcome: 'JUSTIFIED' })).status).toBe(403); // cannot self review
  });

  it('suspending a hospital revokes its staff sessions and blocks sign in', async () => {
    const salemCoord = await c.login('coord.salem@demo.in');
    expect((await salemCoord.get('/api/recipients')).status).toBe(200);
    const sotto = await c.login('sotto@demo.in');
    expect((await sotto.post(`/api/orgs/${ids.salem}/decision`).set(H).send({ decision: 'SUSPEND' })).status).toBe(400); // reason required
    expect((await sotto.post(`/api/orgs/${ids.salem}/decision`).set(H).send({ decision: 'SUSPEND', reason: 'Licence under review' })).status).toBe(200);
    expect((await salemCoord.get('/api/recipients')).status).toBe(401);
    expect((await request(c.app).post('/api/auth/staff/login').set(H).send({ email: 'coord.salem@demo.in', password: 'Demo@Organ2026' })).status).toBe(401);
    expect((await sotto.post(`/api/orgs/${ids.salem}/decision`).set(H).send({ decision: 'REACTIVATE' })).status).toBe(200);
    expect((await request(c.app).post('/api/auth/staff/login').set(H).send({ email: 'coord.salem@demo.in', password: 'Demo@Organ2026' })).status).toBe(200);
  });

  it('a disabled staff account cannot sign in', async () => {
    const admin = await c.login('admin.chennai@demo.in');
    const target = (await c.one<{ id: string }>(`SELECT id FROM users WHERE email = 'logistics.chennai@demo.in'`)).id;
    expect((await admin.patch(`/api/staff/${target}`).set(H).send({ status: 'DISABLED' })).status).toBe(200);
    expect((await request(c.app).post('/api/auth/staff/login').set(H).send({ email: 'logistics.chennai@demo.in', password: 'Demo@Organ2026' })).status).toBe(401);
    expect((await admin.patch(`/api/staff/${(await c.one<{ id: string }>(`SELECT id FROM users WHERE email = 'admin.chennai@demo.in'`)).id}`).set(H).send({ status: 'DISABLED' })).status).toBe(400); // not yourself
  });
});
