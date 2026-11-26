import { test, expect, demoStaff } from '../fixtures';

/** AI assist features as a user meets them. The test server runs without Gemini, so results come from the rules. */
test.describe('AI assist', () => {
  test('ICU notes fill the new-case form and mark what was filled', async ({ page }) => {
    await demoStaff(page, 'icu.chennai@demo.in');
    await page.goto('/staff/cases/new');
    await page.getByLabel('ICU notes').fill('34 y/M, RTA last night, GCS 3, pupils fixed. On noradrenaline. B +ve, 70 kg, 172 cm. MLC registered.');
    await page.getByRole('button', { name: 'Fill the form' }).click();
    await expect(page.getByLabel('Age')).toHaveValue('34');
    await expect(page.getByLabel('Glasgow Coma Scale')).toHaveValue('3');
    await expect(page.getByLabel('Weight (kg)')).toHaveValue('70');
    await expect(page.getByLabel('Age')).toHaveClass(/ai-filled/);
    await expect(page.getByText('On vasopressor or inotrope support')).toBeVisible();
    await expect(page.getByText(/Fields outlined in teal were filled from the notes/)).toBeVisible();
    await expect(page.locator('.ai-chip', { hasText: 'Rules' })).toBeVisible();
  });

  test('form checker flags the draft Form 10 before verification', async ({ page }) => {
    await demoStaff(page, 'coord.salem@demo.in');
    const cases = await page.request.get('/api/cases', { headers: { 'X-Requested-With': 'peer-organ-web' } }).then((r) => r.json());
    const c = cases.find((x: any) => x.stage === 'BRAIN_DEATH_TESTING');
    await page.goto(`/staff/cases/${c.id}`);
    await page.getByRole('tab', { name: 'Documents' }).click();
    await page.getByRole('button', { name: 'AI check' }).first().click();
    const d = page.getByRole('dialog');
    await expect(d.getByText(/problem.* to resolve before verification/)).toBeVisible();
    await expect(d.getByText('The second brainstem death test is not recorded yet')).toBeVisible();
  });

  test('briefing on the dashboard, and the light / dark switch', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff');
    const brief = page.getByRole('region', { name: "Today's briefing" });
    await expect(brief).toContainText(/Anitha/);
    await expect(brief.getByRole('link').first()).toBeVisible();
    const html = page.locator('html');
    const before = await html.getAttribute('data-theme');
    await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
    await expect(html).not.toHaveAttribute('data-theme', before ?? '');
    await page.reload();
    await expect(html).not.toHaveAttribute('data-theme', before ?? ''); // the choice is remembered
  });

  test('blood shortage forecast with a suggested action', async ({ page }) => {
    await demoStaff(page, 'bank.chennai@demo.in');
    await page.goto('/staff/blood');
    const card = page.locator('.card', { hasText: '7 day red cell forecast' });
    await expect(card.locator('tbody tr')).toHaveCount(8);
    await expect(card.getByText(/Runs out|Below minimum|May run out/).first()).toBeVisible();
    await expect(card.getByRole('button', { name: /Send appeal|Plan camp|Request transfer/ }).first()).toBeVisible();
  });
});
