/**
 * End-to-end smoke test against a running server (default http://localhost:4000).
 * Walks a complete deceased-donor kidney journey across hospitals, plus citizen,
 * AI, exchange, governance and audit flows. Uses the demo seed accounts.
 *
 *   node scripts/smoke.mjs [baseUrl]
 */
const BASE = process.argv[2] ?? 'http://localhost:4000';
const PW = 'Demo@Organ2026';
let failures = 0;

class Client {
  constructor(name) {
    this.name = name;
    this.cookie = '';
  }
  async req(method, path, body) {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'peer-organ-web', ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : await res.arrayBuffer();
    if (!res.ok) {
      const err = new Error(`${this.name} ${method} ${path} → ${res.status} ${JSON.stringify(data?.error ?? data)}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  get = (p) => this.req('GET', p);
  post = (p, b = {}) => this.req('POST', p, b);
  patch = (p, b = {}) => this.req('PATCH', p, b);
}

async function staff(email) {
  const c = new Client(email);
  await c.post('/api/auth/staff/login', { email, password: PW });
  return c;
}

async function step(name, fn) {
  try {
    const r = await fn();
    console.log(`  ✔ ${name}${r ? ' — ' + r : ''}`);
  } catch (e) {
    failures++;
    console.log(`  ✘ ${name}\n      ${e.message}`);
  }
}

const HOSP_EMAIL = { Chennai: 'chennai', Kovai: 'kovai', Madurai: 'madurai', Vellore: 'vellore', Rockfort: 'trichy', Salem: 'salem' };
const keyFor = (hospitalName) => Object.entries(HOSP_EMAIL).find(([k]) => hospitalName.includes(k))[1];
const LAB = { chennai: 'lab.chennai', kovai: 'lab.kovai', vellore: 'lab.vellore', madurai: 'surgeon.madurai', trichy: 'coord.trichy', salem: 'coord.salem' };

console.log(`Smoke test against ${BASE}\n`);
const anon = new Client('anon');
await step('health', async () => (await anon.get('/api/health')).ok && 'ok');
await step('public stats', async () => `${(await anon.get('/api/public/stats')).waiting} waiting`);
await step('unauthenticated access is rejected', async () => {
  try {
    await anon.get('/api/cases');
    throw new Error('expected 401');
  } catch (e) {
    if (e.status !== 401) throw e;
    return '401';
  }
});
await step('CSRF header is enforced', async () => {
  const r = await fetch(BASE + '/api/auth/staff/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'x@y.z', password: 'x' }) });
  if (r.status !== 403) throw new Error(`expected 403, got ${r.status}`);
  return '403';
});

const coord = await staff('coord.chennai@demo.in');
const sotto = await staff('sotto@demo.in');
let caseId, kidney, offer, recipientKey;

await step('coordinator workspace', async () => JSON.stringify(await coord.get('/api/analytics/workspace')));
await step('find case ready for allocation', async () => {
  const cases = await coord.get('/api/cases');
  const c = cases.find((x) => x.stage === 'ALLOCATION');
  caseId = c.id;
  const full = await coord.get(`/api/cases/${caseId}`);
  kidney = full.organs.find((o) => o.organ === 'KIDNEY' && o.status === 'AVAILABLE');
  return `${c.case_no}, checklist ready=${full.checklist.ready}`;
});
await step('hospital isolation: Kovai cannot open Chennai case', async () => {
  const kv = await staff('coord.kovai@demo.in');
  try {
    await kv.get(`/api/cases/${caseId}`);
    throw new Error('expected 403');
  } catch (e) {
    if (e.status !== 403) throw e;
    return '403';
  }
});
await step('allocation preview', async () => {
  const p = await coord.get(`/api/allocation/organs/${kidney.id}/preview`);
  const top = p.ranked[0];
  return `${p.ranked.length} ranked / ${p.excluded.length} excluded; #1 ${top.registryId} ${top.total} pts (AI ${top.ai?.probability})`;
});
await step('run allocation → offers dispatched', async () => {
  const r = await coord.post(`/api/allocation/organs/${kidney.id}/run`);
  return `fastTrack=${r.fastTrack}, nonUtilRisk=${r.nonUtilRisk}`;
});
await step('offer received by top hospital', async () => {
  const full = await sotto.get(`/api/cases/${caseId}`);
  const o = full.organs.find((x) => x.id === kidney.id);
  offer = o.offers.find((f) => f.status === 'PENDING');
  recipientKey = keyFor(offer.hospital_name);
  return `${offer.hospital_name} for ${offer.registry_id}`;
});
await step('other hospital cannot respond to that offer', async () => {
  const other = recipientKey === 'kovai' ? 'coord.madurai@demo.in' : 'coord.kovai@demo.in';
  const c = await staff(other);
  try {
    await c.post(`/api/offers/${offer.id}/respond`, { accept: true });
    throw new Error('expected 403');
  } catch (e) {
    if (e.status !== 403) throw e;
    return '403';
  }
});
const rc = await staff(`coord.${recipientKey}@demo.in`);
await step('offer detail shows explainable ranking', async () => {
  const d = await rc.get(`/api/offers/${offer.id}`);
  return `breakdown ${JSON.stringify(d.rankingEntry.breakdown)}; route ${d.route.best.mode} ${d.route.best.etaMinutes}min`;
});
await step('accept offer', async () => (await rc.post(`/api/offers/${offer.id}/respond`, { accept: true })).accepted && 'accepted');
await step('physical crossmatch (negative)', async () => {
  const lab = await staff(`${LAB[recipientKey]}@demo.in`);
  return (await lab.post(`/api/offers/${offer.id}/crossmatch`, { result: 'NEGATIVE', method: 'FLOW' })).status;
});
await step('cross-clamp recorded', async () => (await coord.post(`/api/cases/${caseId}/cross-clamp`, {})).ok && 'ok');
await step('transport planned', async () => {
  const log = await staff('logistics.chennai@demo.in');
  const r = await log.post(`/api/logistics/organs/${kidney.id}/transport`, {});
  return `${r.transport.mode} ${r.transport.distance_km} km ETA ${r.transport.eta_minutes} min${r.warning ? ' WARN ' + r.warning : ''}`;
});
let label;
await step('organ packaged and sealed (QR label)', async () => {
  const r = await coord.post(`/api/custody/organs/${kidney.id}/package`, { sealIntact: true, tempC: 4 });
  label = r.label_code;
  return label;
});
await step('custody handoff to transport team', async () => (await coord.post(`/api/custody/packages/${label}/scan`, { event: 'HANDOFF', toParty: 'Ambulance TN-01-AB-1234', sealIntact: true, tempC: 4.2 })).status);
await step('IoT device telemetry with cold-chain breach alert', async () => {
  const admin = await staff('admin.chennai@demo.in');
  const dev = await admin.post('/api/custody/devices', { name: 'Cold box #7' });
  const r = await fetch(BASE + '/api/custody/telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Key': dev.apiKey }, body: JSON.stringify({ labelCode: label, readings: [{ tempC: 4.1 }, { tempC: 9.5 }] }) });
  const j = await r.json();
  if (!j.breach) throw new Error('breach not detected');
  return 'breach detected';
});
await step('recipient hospital confirms receipt', async () => (await rc.post(`/api/custody/packages/${label}/scan`, { event: 'RECEIVED', sealIntact: true, tempC: 5 })).status);
await step('transplant recorded', async () => {
  const surgeonEmail = recipientKey === 'salem' ? 'coord.salem@demo.in' : `surgeon.${recipientKey}@demo.in`;
  const s = await staff(surgeonEmail);
  return (await s.post(`/api/logistics/organs/${kidney.id}/transplanted`, {})).ok && 'transplanted';
});

await step('brain-stem death test 2 (Salem, ≥6 h after test 1)', async () => {
  const icu = await staff('icu.salem@demo.in');
  const cases = await icu.get('/api/cases');
  const c = cases.find((x) => x.stage === 'BRAIN_DEATH_TESTING');
  const dir = await icu.get('/api/staff/directory');
  const by = (n) => dir.find((u) => u.name.includes(n)).id;
  const r = await icu.post(`/api/cases/${c.id}/brain-death-tests`, {
    testNo: 2,
    performedAt: new Date().toISOString(),
    board: { inCharge: by('Lakshmi'), nominated: by('Ayesha'), neuro: by('Karthik'), treating: by('Vignesh') },
    findings: { pupilsFixed: true, cornealReflexAbsent: true, oculocephalicAbsent: true, vestibuloOcularAbsent: true, gagCoughAbsent: true, motorResponseAbsent: true, apnoeaTestPositive: true, preconditionsMet: true },
  });
  return r.result;
});

await step('AI compatibility checker', async () => {
  const r = await coord.post('/api/compat/check', {
    organ: 'KIDNEY', citHours: 8,
    donor: { age: 45, sex: 'M', bloodGroup: 'O+', hla: { A: ['A2', 'A24'], B: ['B35', 'B51'], DR: ['DR15', 'DR7'] }, creatinine: 1.1 },
    recipient: { age: 38, sex: 'F', bloodGroup: 'B+', hla: { A: ['A2', 'A11'], B: ['B35', 'B44'], DR: ['DR15', 'DR4'] }, unacceptableAntigens: ['B51'], dialysisYears: 3 },
  });
  return `compatible=${r.compatible} (virtual XM should fail on B51), P(graft 1y)=${r.ai.probability}`;
});
await step('model card', async () => `AUC ${(await coord.get('/api/compat/model-card')).graftSurvival.metrics.auc}`);

await step('paired exchange solver + two-person approval', async () => {
  const r = await sotto.post('/api/exchange/run');
  if (!r.approval) return `no cycles (${JSON.stringify(r.run.stats)})`;
  try {
    await sotto.post(`/api/approvals/${r.approval.id}/decide`, { approve: true });
    throw new Error('self-approval should be blocked');
  } catch (e) {
    if (e.status !== 403) throw e;
  }
  const s2 = await staff('sotto2@demo.in');
  await s2.post(`/api/approvals/${r.approval.id}/decide`, { approve: true });
  return `${r.run.stats.transplants} transplants in ${r.run.cycles.length} cycle(s); self-approval blocked; approved by 2nd officer`;
});

await step('citizen OTP login, e-KYC, pledge, certificate', async () => {
  const c = new Client('citizen');
  const otp = await c.post('/api/auth/citizen/otp', { phone: '9123456780' });
  await c.post('/api/auth/citizen/verify', { phone: '9123456780', code: otp.devCode, name: 'Test Citizen' });
  // 23456789012 + Verhoeff check digit computed server-side in the seed; use a known-valid number
  await c.post('/api/auth/citizen/kyc', { name: 'Test Citizen', dob: '1990-01-01', sex: 'F', abha: '91-1111-2222-3333', consent: true });
  const p = await c.post('/api/pledges', { organs: ['KIDNEY', 'CORNEA'], tissues: [], nominees: [{ name: 'Family Member', relationship: 'Mother', phone: '9123456781' }], carePreferences: { faith: 'Christian', faithCounsellor: true }, declaration: true });
  const pdf = await c.get('/api/pledges/certificate.pdf');
  const v = await anon.get(`/api/public/verify-pledge/${p.pledge_no}`);
  return `${p.pledge_no}; PDF ${pdf.byteLength} bytes; public verify valid=${v.valid} name=${v.name}`;
});
await step('citizen cannot reach staff APIs', async () => {
  const c = new Client('citizen2');
  const otp = await c.post('/api/auth/citizen/otp', { phone: '9876543210' });
  await c.post('/api/auth/citizen/verify', { phone: '9876543210', code: otp.devCode });
  try {
    await c.get('/api/recipients');
    throw new Error('expected 403');
  } catch (e) {
    if (e.status !== 403) throw e;
    return '403';
  }
});
await step('patient portal (no donor data)', async () => {
  const c = new Client('patient');
  const otp = await c.post('/api/auth/citizen/otp', { phone: '9876500001' });
  await c.post('/api/auth/citizen/verify', { phone: '9876500001', code: otp.devCode });
  const me = await c.get('/api/patient/me');
  const leakKeys = ['donor_name', 'case_no', 'donor_hospital', 'donor_hla', 'patient_ref', 'family'];
  const leaked = leakKeys.filter((k) => JSON.stringify(me).includes(`"${k}"`));
  if (leaked.length) throw new Error(`donor data leaked: ${leaked.join(', ')}`);
  await c.post('/api/patient/letters', { recipientId: me.find((r) => r.status === 'TRANSPLANTED').id, body: 'Thank you to the family who gave me a second chance at life. I think of you every day.' });
  return `${me.length} listings; letter submitted for moderation`;
});

await step('analytics overview (state)', async () => {
  const a = await sotto.get('/api/analytics/overview');
  return `funnel ${JSON.stringify(a.funnel)}`;
});
await step('integrity flags present', async () => `${(await sotto.get('/api/flags')).length} open`);
await step('audit chain verifies', async () => {
  const r = await sotto.get('/api/audit/verify');
  if (!r.ok) throw new Error(`broken at ${r.brokenAt}`);
  return `${r.checked} entries, head ${r.headHash.slice(0, 12)}…`;
});

console.log(failures ? `\n${failures} step(s) failed` : '\nAll smoke steps passed');
process.exit(failures ? 1 : 0);
