import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { boot, H, type Ctx } from './helpers.js';

describe('citizen profile and change requests', () => {
  let ctx: Ctx;
  let priya: ReturnType<typeof request.agent>;
  let sotto: ReturnType<typeof request.agent>;
  beforeAll(async () => {
    ctx = await boot();
    priya = await ctx.citizen('9876543210');
    sotto = await ctx.login('sotto@demo.in');
  }, 180_000);

  it('shows the profile with Aadhaar masked and locked', async () => {
    const p = (await priya.get('/api/profile').set(H)).body;
    expect(p.identityVerified).toBe(true);
    expect(p.aadhaar.masked).toMatch(/^XXXX XXXX \d{4}$/);
    expect(p.aadhaar.locked).toBe(true);
    expect(JSON.stringify(p)).not.toMatch(/aadhaar_token/);
  });

  it('a verified citizen cannot redo e-KYC to change Aadhaar, name or date of birth', async () => {
    const r = await priya.post('/api/auth/citizen/kyc').set(H).send({ name: 'Someone Else', dob: '1990-01-01', sex: 'F', aadhaar: '345678901238', consent: true });
    expect(r.status).toBe(409);
    const again = await priya.post('/api/profile/aadhaar').set(H).send({ aadhaar: '345678901238', consent: true });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/cannot be changed/);
  });

  it('everyday details save at once; identity fields cannot be sent this way', async () => {
    const ok = await priya.patch('/api/profile').set(H).send({ email: 'priya.demo@example.org', address: '12 Lake View Road, Chennai', emergencyContact: { name: 'Ravi Raman', relationship: 'Brother', phone: '9876512345' }, notifySms: false });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ email: 'priya.demo@example.org', notify_sms: false });
    expect(ok.body.emergency_contact.name).toBe('Ravi Raman');
    expect((await priya.patch('/api/profile').set(H).send({ name: 'New Name' })).status).toBe(400);
    expect((await priya.patch('/api/profile').set(H).send({ aadhaar_last4: '0000' })).status).toBe(400);
  });

  it('a name change waits for the State authority, then applies', async () => {
    const r = await priya.post('/api/profile/requests').set(H).send({ field: 'name', value: 'Priya Raman Krishnan', reason: 'Name changed after marriage; gazette notification available.' });
    expect(r.status).toBe(201);
    const req = r.body.requests.find((x: any) => x.field === 'name' && x.status === 'PENDING');
    expect(req.old_value).toBe('Priya Raman');
    expect((await ctx.one<any>(`SELECT name FROM users WHERE phone = '9876543210'`)).name).toBe('Priya Raman');
    expect((await priya.post('/api/profile/requests').set(H).send({ field: 'name', value: 'Another Name', reason: 'A second pending request for the same field' })).status).toBe(409);
    const list = (await sotto.get('/api/profile-requests').set(H)).body;
    const row = list.find((x: any) => x.id === req.id);
    expect(row.person_phone).toMatch(/^98••••••10$/);
    expect((await sotto.post(`/api/profile-requests/${req.id}/decide`).set(H).send({ approve: true, note: 'Gazette copy checked' })).status).toBe(200);
    expect((await ctx.one<any>(`SELECT name FROM users WHERE phone = '9876543210'`)).name).toBe('Priya Raman Krishnan');
    expect((await sotto.post(`/api/profile-requests/${req.id}/decide`).set(H).send({ approve: true })).status).toBe(409);
  });

  it('a rejection needs a reason and changes nothing', async () => {
    const r = await priya.post('/api/profile/requests').set(H).send({ field: 'dob', value: '1990-05-01', reason: 'Date of birth was entered wrongly at registration' });
    const id = r.body.requests.find((x: any) => x.field === 'dob' && x.status === 'PENDING').id;
    expect((await sotto.post(`/api/profile-requests/${id}/decide`).set(H).send({ approve: false })).status).toBe(400);
    expect((await sotto.post(`/api/profile-requests/${id}/decide`).set(H).send({ approve: false, note: 'Does not match the Aadhaar record' })).status).toBe(200);
    expect((await ctx.one<any>(`SELECT dob::text AS d FROM users WHERE phone = '9876543210'`)).d).toBe('1994-04-12');
  });

  it('a new mobile number must be confirmed by OTP, and approval signs the citizen out', async () => {
    const citizen = await ctx.citizen('9876500003');
    expect((await citizen.post('/api/profile/requests').set(H).send({ field: 'phone', value: '9123400011', reason: 'Changed my mobile connection' })).status).toBe(400);
    expect((await citizen.post('/api/profile/phone-otp').set(H).send({ phone: '9876500001' })).status).toBe(409);
    const otp = await citizen.post('/api/profile/phone-otp').set(H).send({ phone: '9123400011' });
    expect(otp.body.devCode).toMatch(/^\d{6}$/);
    expect((await citizen.post('/api/profile/requests').set(H).send({ field: 'phone', value: '9123400011', reason: 'Changed my mobile connection', otp: '000000' })).status).toBe(401);
    const otp2 = await citizen.post('/api/profile/phone-otp').set(H).send({ phone: '9123400011' });
    const ok = await citizen.post('/api/profile/requests').set(H).send({ field: 'phone', value: '9123400011', reason: 'Changed my mobile connection', otp: otp2.body.devCode });
    expect(ok.status).toBe(201);
    const id = ok.body.requests.find((x: any) => x.field === 'phone').id;
    await sotto.post(`/api/profile-requests/${id}/decide`).set(H).send({ approve: true });
    expect((await ctx.one<any>(`SELECT count(*)::int AS n FROM users WHERE phone = '9123400011'`)).n).toBe(1);
    expect((await citizen.get('/api/profile').set(H)).status).toBe(401);
  });

  it('a citizen can cancel their own pending request', async () => {
    const r = await priya.post('/api/profile/requests').set(H).send({ field: 'sex', value: 'O', reason: 'Updating my recorded gender identity' });
    const id = r.body.requests.find((x: any) => x.field === 'sex' && x.status === 'PENDING').id;
    const c = await priya.post(`/api/profile/requests/${id}/cancel`).set(H).send({});
    expect(c.body.requests.find((x: any) => x.id === id).status).toBe('CANCELLED');
  });

  it('only reviewers see the request list; staff get their own staff profile', async () => {
    const coord = await ctx.login('coord.chennai@demo.in');
    expect((await coord.get('/api/profile-requests').set(H)).status).toBe(403);
    const own = (await coord.get('/api/profile').set(H)).body;
    expect(own.kind).toBe('STAFF');
    expect(own.org_name).toMatch(/Chennai/);
    expect(own.reviewer).toBe('ORG');
    expect((await priya.get('/api/profile-requests').set(H)).status).toBe(403);
    expect((await request(ctx.app).get('/api/profile').set(H)).status).toBe(401);
  });

  it('public statistics include blood figures for the impact charts', async () => {
    const s = (await request(ctx.app).get('/api/public/stats').set(H)).body;
    expect(s.blood.donations12m).toBeGreaterThan(0);
    expect(s.blood.unitsGiven12m).toBeGreaterThan(0);
    expect(s.transplants).toBeGreaterThan(0);
  });

  it('staff: preferences save directly; identity fields cannot be sent that way', async () => {
    const coord = await ctx.login('coord.chennai@demo.in');
    const ok = await coord.patch('/api/profile').set(H).send({ preferredLang: 'ta', notifySms: false });
    expect(ok.body).toMatchObject({ preferred_lang: 'ta', notify_sms: false });
    expect((await coord.patch('/api/profile').set(H).send({ email: 'x@y.in' })).status).toBe(400);
    expect((await coord.post('/api/profile/requests').set(H).send({ field: 'dob', value: '1990-01-01', reason: 'Not a staff field at all' })).status).toBe(400);
    expect((await coord.post('/api/profile/aadhaar').set(H).send({ aadhaar: '456789012341', consent: true })).status).toBe(403);
  });

  it("a hospital staff member's change is approved by their hospital administrator, not another hospital's", async () => {
    const coord = await ctx.login('coord.chennai@demo.in');
    const r = await coord.post('/api/profile/requests').set(H).send({ field: 'designation', value: 'Chief Transplant Coordinator', reason: 'Promoted by the hospital board this month' });
    expect(r.status).toBe(201);
    const req = r.body.requests.find((x: any) => x.field === 'designation');
    expect(req.reviewer_scope).toBe('ORG');
    const kovaiAdmin = await ctx.login('admin.kovai@demo.in');
    expect((await kovaiAdmin.get('/api/profile-requests').set(H)).body.some((x: any) => x.id === req.id)).toBe(false);
    expect((await kovaiAdmin.post(`/api/profile-requests/${req.id}/decide`).set(H).send({ approve: true })).status).toBe(403);
    const admin = await ctx.login('admin.chennai@demo.in');
    expect((await admin.get('/api/profile-requests').set(H)).body.some((x: any) => x.id === req.id)).toBe(true);
    expect((await admin.post(`/api/profile-requests/${req.id}/decide`).set(H).send({ approve: true })).status).toBe(200);
    expect((await ctx.one<any>(`SELECT designation FROM users WHERE email = 'coord.chennai@demo.in'`)).designation).toBe('Chief Transplant Coordinator');
  });

  it("a hospital administrator's own change goes to the State, and nobody approves their own", async () => {
    const admin = await ctx.login('admin.chennai@demo.in');
    const r = await admin.post('/api/profile/requests').set(H).send({ field: 'hpr', value: '71-1000-2000-9999', reason: 'HPR record was re-issued by the council' });
    const req = r.body.requests.find((x: any) => x.field === 'hpr');
    expect(req.reviewer_scope).toBe('STATE');
    expect((await admin.post(`/api/profile-requests/${req.id}/decide`).set(H).send({ approve: true })).status).toBe(403);
    expect((await sotto.post(`/api/profile-requests/${req.id}/decide`).set(H).send({ approve: true })).status).toBe(200);
    expect(await ctx.one<any>(`SELECT hpr_id, hpr_verified FROM users WHERE email = 'admin.chennai@demo.in'`)).toMatchObject({ hpr_id: '71-1000-2000-9999', hpr_verified: true });
    expect((await admin.post('/api/profile/requests').set(H).send({ field: 'hpr', value: '12', reason: 'An invalid HPR identifier' })).status).toBe(400);
  });

  it('a new work email must be unique and signs the person out when approved', async () => {
    const lab = await ctx.login('lab.chennai@demo.in');
    expect((await lab.post('/api/profile/requests').set(H).send({ field: 'email', value: 'coord.chennai@demo.in', reason: 'Trying to take a colleague address' })).status).toBe(409);
    const r = await lab.post('/api/profile/requests').set(H).send({ field: 'email', value: 'mary.thomas@demo.in', reason: 'New hospital email convention' });
    const id = r.body.requests.find((x: any) => x.field === 'email').id;
    await (await ctx.login('admin.chennai@demo.in')).post(`/api/profile-requests/${id}/decide`).set(H).send({ approve: true });
    expect((await lab.get('/api/profile').set(H)).status).toBe(401);
    await ctx.login('mary.thomas@demo.in');
  });
});
