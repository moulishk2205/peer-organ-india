import { test, expect, demoStaff } from '../fixtures';
import type { Page } from '@playwright/test';

/**
 * Performance budgets on localhost (no network latency), measured with real browser APIs:
 * Largest Contentful Paint, DOMContentLoaded and transferred JS. Values are attached to the
 * report so regressions are visible over time.
 */
async function measure(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle');
  return page.evaluate(
    () =>
      new Promise<{ lcp: number; dcl: number; jsKb: number; cssKb: number; requests: number }>((resolve) => {
        let lcp = 0;
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) lcp = Math.max(lcp, e.startTime);
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        setTimeout(() => {
          const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
          const res = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
          const sum = (ext: string) => Math.round(res.filter((r) => r.name.split('?')[0].endsWith(ext)).reduce((s, r) => s + (r.encodedBodySize || r.transferSize || 0), 0) / 1024);
          resolve({ lcp: Math.round(lcp), dcl: Math.round(nav.domContentLoadedEventEnd), jsKb: sum('.js'), cssKb: sum('.css'), requests: res.length });
        }, 500);
      }),
  );
}

test.describe('Performance budgets', () => {
  test('landing page', async ({ page }, info) => {
    const m = await measure(page, '/');
    await info.attach('landing-metrics', { body: JSON.stringify(m, null, 2), contentType: 'application/json' });
    expect(m.lcp, 'LCP').toBeLessThan(2500);
    expect(m.dcl, 'DOMContentLoaded').toBeLessThan(2000);
    expect(m.jsKb, 'JS on first load (KB, uncompressed by server)').toBeLessThan(700);
  });

  test('staff dashboard', async ({ page }, info) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const m = await measure(page, '/staff');
    await info.attach('dashboard-metrics', { body: JSON.stringify(m, null, 2), contentType: 'application/json' });
    expect(m.lcp, 'LCP').toBeLessThan(2500);
    expect(m.requests, 'requests').toBeLessThan(60);
  });

  test('allocation API answers quickly over the full waiting list', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const cases = await (await page.request.get('/api/cases')).json();
    const c = cases.find((x: any) => x.stage === 'ALLOCATION');
    const d = await (await page.request.get(`/api/cases/${c.id}`)).json();
    const organ = d.organs.find((o: any) => o.status === 'AVAILABLE');
    const t0 = Date.now();
    const r = await page.request.get(`/api/allocation/organs/${organ.id}/preview`);
    const ms = Date.now() - t0;
    expect(r.ok()).toBeTruthy();
    const body = await r.json();
    expect(body.ranked.length + body.excluded.length).toBeGreaterThan(50);
    expect(ms, 'ranking preview latency (ms)').toBeLessThan(3000);
  });
});
