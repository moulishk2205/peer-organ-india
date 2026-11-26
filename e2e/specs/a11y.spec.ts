import AxeBuilder from '@axe-core/playwright';
import { test, expect, demoStaff, demoCitizen, api } from '../fixtures';
import type { Page } from '@playwright/test';

/**
 * Automated accessibility checks (WCAG 2.1 A/AA rules from axe-core). Fails on serious or
 * critical violations. Animations are settled first so reveal transitions do not cause
 * transient colour-contrast readings.
 */
async function scan(page: Page, label: string) {
  // axe-core fetches stylesheets to inspect them; the app's CSP (connect-src 'self') blocks that
  // for Google Fonts. That console message comes from the test tool, not the app.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForLoadState('networkidle');
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const summary = bad
    .map((v) => {
      const nodes = v.nodes.map((n) => {
        const d = (n.any[0]?.data ?? {}) as { fgColor?: string; bgColor?: string; contrastRatio?: number };
        return `   ${n.target.join(' ')}${d.fgColor ? `  fg ${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}` : ''}`;
      });
      return `${v.id} (${v.impact}): ${v.help}\n${nodes.join('\n')}`;
    })
    .join('\n');
  expect(bad.map((v) => v.id), `${label}: accessibility violations\n${summary}`).toEqual([]);
}

test.describe('Accessibility', () => {
  test.beforeEach(({ allowConsole }) => allowConsole(/violates the following Content Security Policy directive: "connect-src 'self'"/));
  test('landing page', async ({ page }) => {
    await page.goto('/');
    await scan(page, 'landing');
  });
  test('staff and citizen sign in pages', async ({ page }) => {
    await page.goto('/login/staff');
    await scan(page, 'staff login');
    await page.goto('/login/citizen');
    await scan(page, 'citizen login');
  });
  test('hospital application form', async ({ page }) => {
    await page.goto('/hospitals/apply');
    await scan(page, 'hospital apply');
  });
  test('citizen dashboard', async ({ page }) => {
    await demoCitizen(page, '9876500001');
    await page.goto('/me');
    await expect(page.locator('.journey').first()).toBeVisible();
    await scan(page, 'citizen dashboard');
  });
  test('staff dashboard, case detail, offers and compatibility', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff');
    await expect(page.getByText('Your priorities now')).toBeVisible();
    await scan(page, 'staff dashboard');
    const c = (await api<any[]>(page.request, '/api/cases')).find((x) => x.stage === 'ALLOCATION');
    await page.goto(`/staff/cases/${c.id}`);
    await expect(page.getByRole('tab').first()).toBeVisible();
    await scan(page, 'case detail');
    await page.goto('/staff/offers');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await scan(page, 'offers');
    await page.goto('/staff/compat');
    await page.getByRole('button', { name: 'Run compatibility check' }).click();
    await expect(page.getByText('Potential benefits')).toBeVisible();
    await scan(page, 'compatibility checker');
  });
});
