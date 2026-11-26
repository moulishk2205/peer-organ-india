// Before/after crops of the organs as drawn on a 2x desktop screen.
import { chromium } from '@playwright/test';
const out = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://localhost:4000/', { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
for (const [u, clip] of [[1.6, { x: 800, y: 230, width: 460, height: 500 }], [3.8, { x: 250, y: 230, width: 420, height: 500 }], [6.0, { x: 740, y: 300, width: 520, height: 380 }], [8.1, { x: 190, y: 240, width: 500, height: 480 }]]) {
  await page.evaluate((u) => { const el = document.querySelector('.oj'), st = document.querySelector('.oj-stage'); scrollTo(0, el.getBoundingClientRect().top + scrollY + (u / 11.2) * (el.offsetHeight - st.offsetHeight)); }, u);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}-u${u}.png`, clip });
}
await browser.close();
