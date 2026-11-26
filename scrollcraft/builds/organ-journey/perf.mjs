import { chromium } from '@playwright/test';
const browser = await chromium.launch({ args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
for (const [name, vp, dsf] of [['desktop', { width: 1440, height: 900 }, 1], ['desktop-2x', { width: 1440, height: 900 }, 2], ['phone', { width: 390, height: 844 }, 3]]) {
  const page = await browser.newPage({ viewport: vp, deviceScaleFactor: dsf });
  await page.goto('http://localhost:4000/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async () => {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const out = { gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'none' };
    const el = document.querySelector('.oj'), st = document.querySelector('.oj-stage');
    const span = el.offsetHeight - st.offsetHeight;
    const top = el.getBoundingClientRect().top + scrollY;
    for (const [name, a, b] of [['hold', 0.2, 1.9], ['morph', 2.2, 3.3], ['peak', 8.6, 9.9], ['finale', 10, 11.1]]) {
      const d = []; let last = performance.now(); let i = 0; const N = 80;
      await new Promise((res) => { const f = (t) => { d.push(t - last); last = t; const u = a + ((b - a) * i) / N; scrollTo(0, top + (u / 11.2) * span); i++; if (i <= N) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      d.shift(); d.sort((x, y) => x - y);
      out[name] = `${d[Math.floor(d.length * 0.5)].toFixed(1)} / ${d[Math.floor(d.length * 0.95)].toFixed(1)}`;
    }
    return out;
  });
  console.log(name, JSON.stringify(r));
  await page.close();
}
await browser.close();
