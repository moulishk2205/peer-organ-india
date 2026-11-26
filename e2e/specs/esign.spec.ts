import AxeBuilder from '@axe-core/playwright';
import { test, expect, demoStaff } from '../fixtures';

const H = { 'X-Requested-With': 'peer-organ-web' };

test.describe('Online signatures', () => {
  test.beforeEach(({ allowConsole }) => allowConsole(/violates the following Content Security Policy directive: "connect-src 'self'"/));

  test('a Board member signs Form 10 from the dashboard prompt', async ({ page }) => {
    await demoStaff(page, 'neuro.chennai@demo.in');
    await page.goto('/staff');
    const prompt = page.locator('.card', { hasText: 'Waiting for your signature' });
    await prompt.getByRole('link').first().click();
    await expect(page.getByRole('tab', { name: 'Brainstem death' })).toHaveAttribute('aria-selected', 'true');
    const panel = page.locator('.card', { hasText: 'online signatures' });
    await expect(panel.getByText('2 of 4 signed')).toBeVisible();
    await panel.getByRole('button', { name: 'Sign', exact: true }).click();
    const d = page.getByRole('dialog');
    await d.getByRole('checkbox').check();
    await d.getByLabel(/Your password/).fill('Demo@Organ2026');
    await d.getByRole('button', { name: 'Sign' }).click();
    await expect(panel.getByText('3 of 4 signed')).toBeVisible();
  });

  test('the family signs Form 8 on a phone with a mobile code', async ({ page, browser }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const cases = await page.request.get('/api/cases', { headers: H }).then((r) => r.json());
    const c = cases.find((x: any) => x.stage === 'WORKUP');
    await page.goto(`/staff/cases/${c.id}?tab=consent`);
    await page.getByRole('button', { name: 'Resend link' }).click();
    const link = await page.locator('a[href*="/sign/"]').first().getAttribute('href');

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const fam = await phone.newPage();
    await fam.goto(link!);
    await expect(fam.getByRole('heading', { name: 'Consent for organ donation' })).toBeVisible();
    await expect(fam.getByText('Kavya Prakash, mother')).toBeVisible();
    const a11y = await new AxeBuilder({ page: fam }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(a11y.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    await fam.getByRole('button', { name: 'Send me the code' }).click();
    const hint = await fam.getByText(/Demo mode: the code is/).textContent();
    await fam.getByLabel(/Code sent to/).fill(hint!.match(/\d{6}/)![0]);
    await fam.getByRole('checkbox').check();
    await fam.getByRole('button', { name: 'Sign the consent form' }).click();
    await expect(fam.getByRole('heading', { name: 'Thank you. Your signature is recorded.' })).toBeFocused();
    await phone.close();

    // The coordinator witnesses; the signed PDF appears in the case documents
    await page.reload();
    const panel = page.locator('.card', { hasText: 'Form 8' }).filter({ hasText: 'online signatures' });
    await expect(panel.getByText('1 of 2 signed')).toBeVisible();
    await panel.getByRole('button', { name: 'Sign', exact: true }).click();
    const d = page.getByRole('dialog');
    await d.getByRole('checkbox').check();
    await d.getByLabel(/Your password/).fill('Demo@Organ2026');
    await d.getByRole('button', { name: 'Sign' }).click();
    await expect(panel.getByText(/Signed by everyone/)).toBeVisible();
    await page.getByRole('tab', { name: 'Documents' }).click();
    await expect(page.getByText(/Signed online · 2 signatures/)).toBeVisible();
  });
});
