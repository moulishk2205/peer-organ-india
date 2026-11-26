// Design review helper: full-page screenshots of key screens at desktop and phone widths.
// Usage: node e2e/shots.mjs <outDir> [baseUrl]   (env: SIZES=desktop,phone  ONLY=a,b  SCHEME=light  UI_LANG=ta)
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] ?? 'shots';
const base = process.argv[3] ?? 'http://localhost:4000';
fs.mkdirSync(out, { recursive: true });
const H = { 'X-Requested-With': 'peer-organ-web' };

const pages = [
  { name: 'landing', path: '/', full: true },
  { name: 'signin', path: '/login' },
  { name: 'blood-public', path: '/blood', full: true },
  { name: 'citizen-patient', path: '/me', citizen: '9876500001', full: true },
  { name: 'citizen-blood', path: '/me?tab=blood', citizen: '9876500004', full: true },
  { name: 'citizen-profile', path: '/me?tab=profile', citizen: '9876543210', full: true },
  { name: 'citizen-pledge', path: '/me', citizen: '9876543210', full: true },
  { name: 'staff-dashboard', path: '/staff', staff: 'coord.chennai@demo.in', full: true },
  { name: 'staff-offers', path: '/staff/offers', staff: 'coord.chennai@demo.in' },
  { name: 'new-case', path: '/staff/cases/new', staff: 'icu.chennai@demo.in', full: true },
  { name: 'staff-compat', path: '/staff/compat', staff: 'coord.chennai@demo.in', full: true },
  { name: 'blood-centre', path: '/staff/blood', staff: 'bank.chennai@demo.in', full: true },
  { name: 'blood-storage', path: '/staff/blood?tab=storage', staff: 'bank.chennai@demo.in', full: true },
  { name: 'sotto-analytics', path: '/staff/analytics', staff: 'sotto@demo.in', full: true },
];
const sizes = (process.env.SIZES ?? 'desktop').split(',');
const VIEW = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };

const browser = await chromium.launch();
for (const size of sizes) {
  for (const p of pages) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(p.name)) continue;
    const ctx = await browser.newContext({ viewport: VIEW[size], deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: process.env.SCHEME ?? 'dark' });
    // UI_LANG=ta: open every page in Tamil
    if (process.env.UI_LANG) await ctx.addInitScript((l) => localStorage.setItem('po.lang', l), process.env.UI_LANG);
    const page = await ctx.newPage();
    if (p.staff) await page.request.post(`${base}/api/auth/demo-login`, { data: { email: p.staff }, headers: H });
    if (p.citizen) await page.request.post(`${base}/api/auth/demo-login`, { data: { phone: p.citizen }, headers: H });
    await page.goto(base + '/');
    await page.evaluate((t) => localStorage.setItem('po-theme', t), process.env.SCHEME ?? 'dark');
    await page.goto(base + p.path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    if (p.full) {
      // scroll through so scroll-triggered sections render, then back to the top
      const hgt = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < hgt; y += 400) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(120); }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(400);
    }
    const file = path.join(out, `${p.name}-${size}.png`);
    await page.screenshot({ path: file, fullPage: !!p.full && size === 'desktop' ? true : !!p.full });
    console.log(file);
    await ctx.close();
  }
}
await browser.close();
