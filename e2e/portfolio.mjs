// Portfolio screenshots of the main screens, including the AI features in action.
// Usage (with the demo server running): node e2e/portfolio.mjs [outDir] [baseUrl]
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] ?? 'docs/screenshots';
const base = process.argv[3] ?? 'http://localhost:4000';
fs.mkdirSync(out, { recursive: true });
const H = { 'X-Requested-With': 'peer-organ-web' };
const browser = await chromium.launch();

async function shot(name, { path: p, staff, citizen, theme = 'dark', act, lang, viewport = { width: 1440, height: 900 } }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: theme });
  if (lang) await ctx.addInitScript((l) => localStorage.setItem('po.lang', l), lang);
  const page = await ctx.newPage();
  if (staff) await page.request.post(`${base}/api/auth/demo-login`, { data: { email: staff }, headers: H });
  if (citizen) await page.request.post(`${base}/api/auth/demo-login`, { data: { phone: citizen }, headers: H });
  await page.goto(base + '/');
  await page.evaluate((t) => localStorage.setItem('po-theme', t), theme);
  await page.goto(base + p, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  if (act) await act(page);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(name);
  await ctx.close();
}

await shot('01-landing', { path: '/' });
await shot('02-sign-in', { path: '/login/staff' });
await shot('03-coordinator-dashboard', { path: '/staff', staff: 'coord.chennai@demo.in' });
await shot('04-analytics-equity', { path: '/staff/analytics', staff: 'sotto@demo.in', viewport: { width: 1440, height: 1100 } });
await shot('05-ai-icu-notes-to-case', {
  path: '/staff/cases/new', staff: 'icu.chennai@demo.in',
  act: async (page) => {
    await page.getByLabel('ICU notes').fill('34 y/M, two-wheeler RTA last night. CT: diffuse axonal injury with SAH. GCS 3 off sedation 24 h, pupils fixed, no gag. On noradrenaline 0.2. UO 450 ml/h, Na 152, suspect DI. B +ve, 70 kg, 172 cm. Creat 1.1. MLC registered.');
    await page.getByRole('button', { name: 'Fill the form' }).click();
    await page.waitForSelector('.ai-filled', { timeout: 60000 });
    await page.waitForTimeout(400);
  },
  viewport: { width: 1440, height: 1100 },
});
await shot('06-ai-form-checker', {
  path: '/staff/cases', staff: 'coord.salem@demo.in',
  act: async (page) => {
    await page.getByText('TN-DC-2026-000002').first().click();
    await page.getByRole('tab', { name: 'Documents' }).click();
    await page.getByRole('button', { name: 'AI check' }).first().click();
    await page.getByText(/to resolve before verification|No problems found/).waitFor({ timeout: 90000 });
    await page.waitForTimeout(400);
  },
});
await shot('07-blood-centre-forecast', { path: '/staff/blood', staff: 'bank.chennai@demo.in', act: async (page) => { await page.locator('.card', { hasText: '7 day red cell forecast' }).scrollIntoViewIfNeeded(); }, viewport: { width: 1440, height: 1100 } });
await shot('08-blood-storage', { path: '/staff/blood?tab=storage', staff: 'bank.chennai@demo.in' });
await shot('09-citizen-patient', { path: '/me', citizen: '9876500001' });
await shot('10-public-blood', { path: '/blood' });
await shot('11-phone-dashboard', { path: '/staff', staff: 'coord.chennai@demo.in', viewport: { width: 390, height: 844 } });
// the landing page's organ journey: unit 2.75 is mid hand-over, 10.6 the finale
const journeyAt = (u) => async (page) => {
  await page.evaluate((u) => { const el = document.querySelector('.oj'), st = document.querySelector('.oj-stage'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + (u / 11.2) * (el.offsetHeight - st.offsetHeight)); }, u);
  await page.waitForTimeout(1800);
};
await shot('12-organ-journey-handover', { path: '/', act: journeyAt(2.75) });
await shot('13-organ-journey-finale', { path: '/', act: journeyAt(10.6) });
await shot('14-tamil-citizen-portal', { path: '/me', citizen: '9876500001', lang: 'ta' });
await shot('15-tamil-staff-dashboard', { path: '/staff', staff: 'coord.chennai@demo.in', lang: 'ta' });
await browser.close();
