// Scrubs the organ journey to fixed unit positions and screenshots each one.
// Usage: node scrollcraft/builds/organ-journey/frames.mjs <outDir> <desktop|phone> [units comma list] [reduced]
import { chromium } from '@playwright/test';
import fs from 'node:fs';
const [out, size = 'desktop', list, reduced] = process.argv.slice(2);
const VIEW = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 }, laptop: { width: 1280, height: 720 }, tablet: { width: 768, height: 1024 } }[size];
const units = (list ?? '0,1.6,2.5,2.75,3.0,3.8,4.9,6.0,7.1,8.1,8.9,9.3,9.7,10.6').split(',').map(Number);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: size === 'phone' ? 2 : 1, reducedMotion: reduced ? 'reduce' : 'no-preference' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto('http://localhost:4000/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
if (reduced) {
  await page.screenshot({ path: `${out}/${size}-reduced.png`, fullPage: true });
} else {
  for (const u of units) {
    await page.evaluate((u) => {
      const el = document.querySelector('.oj'), st = document.querySelector('.oj-stage');
      const top = el.getBoundingClientRect().top + scrollY;
      scrollTo(0, top + (u / 11.2) * (el.offsetHeight - st.offsetHeight));
    }, u);
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${out}/${size}-u${String(u).replace('.', '_')}.png` });
  }
}
console.log(JSON.stringify({ errors, nav: await page.evaluate(() => document.querySelector('.pnav-wrap')?.getBoundingClientRect().height) }));
await browser.close();
