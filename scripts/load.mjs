#!/usr/bin/env node
/**
 * Small, dependency-free load test. Signs in as demo users (demo login must be enabled), then
 * runs a mix of the busiest read endpoints with fixed concurrency and reports latency percentiles.
 *
 *   node scripts/load.mjs [baseUrl] [seconds] [concurrency]
 *   node scripts/load.mjs http://localhost:4000 30 25
 *
 * Start the server with a high API_RATE_LIMIT first, or most requests will be rate limited (429).
 */
const BASE = process.argv[2] ?? 'http://localhost:4000';
const SECONDS = Number(process.argv[3] ?? 30);
const CONC = Number(process.argv[4] ?? 25);
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'peer-organ-web' };

async function session(body) {
  const r = await fetch(`${BASE}/api/auth/demo-login`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`demo login failed (${r.status}). Is DEMO_LOGIN enabled?`);
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { ...H, cookie };
}

const coord = await session({ email: 'coord.chennai@demo.in' });
const sotto = await session({ email: 'sotto@demo.in' });
const bank = await session({ email: 'bank.chennai@demo.in' });
const citizen = await session({ phone: '9876500001' });

/** [label, path, headers, weight] — roughly the traffic of a busy morning. */
const MIX = [
  ['public stats', '/api/public/stats', H, 3],
  ['blood availability', '/api/blood/public/availability', H, 3],
  ['staff workspace counts', '/api/analytics/workspace', coord, 4],
  ['offers list', '/api/offers?status=PENDING', coord, 3],
  ['cases list', '/api/cases', coord, 3],
  ['waiting list', '/api/recipients', coord, 2],
  ['state cases', '/api/cases', sotto, 1],
  ['blood dashboard', '/api/blood/bank/dashboard', bank, 2],
  ['citizen overview', '/api/patient/overview', citizen, 3],
];
const bag = MIX.flatMap((m) => Array(m[3]).fill(m));

const lat = new Map(MIX.map((m) => [m[0], []]));
const all = [];
const codes = {};
const end = Date.now() + SECONDS * 1000;

async function worker() {
  while (Date.now() < end) {
    const [label, path, headers] = bag[Math.floor(Math.random() * bag.length)];
    const t = performance.now();
    let status = 0;
    try {
      const r = await fetch(BASE + path, { headers });
      await r.arrayBuffer();
      status = r.status;
    } catch {
      status = -1;
    }
    const ms = performance.now() - t;
    codes[status] = (codes[status] ?? 0) + 1;
    if (status === 200) {
      lat.get(label).push(ms);
      all.push(ms);
    }
  }
}

const pct = (a, p) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const f = (n) => (Number.isFinite(n) ? n.toFixed(0).padStart(6) : '     -');

const t0 = Date.now();
await Promise.all(Array.from({ length: CONC }, worker));
const secs = (Date.now() - t0) / 1000;

console.log(`\n${BASE}  ${SECONDS}s  concurrency ${CONC}`);
console.log(`requests ${Object.values(codes).reduce((a, b) => a + b, 0)}  ok ${all.length}  throughput ${(all.length / secs).toFixed(1)} req/s  status ${JSON.stringify(codes)}\n`);
console.log('endpoint'.padEnd(26) + '     n    p50    p95    p99   (ms)');
for (const [label, a] of lat) console.log(label.padEnd(26) + String(a.length).padStart(6) + f(pct(a, 50)) + f(pct(a, 95)) + f(pct(a, 99)));
console.log('all'.padEnd(26) + String(all.length).padStart(6) + f(pct(all, 50)) + f(pct(all, 95)) + f(pct(all, 99)));
