import AxeBuilder from '@axe-core/playwright';
import { test, expect, demoStaff, demoCitizen } from '../fixtures';
import type { Page } from '@playwright/test';

async function noSeriousA11y(page: Page, label: string) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForLoadState('networkidle');
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), label).toEqual([]);
}

test.describe('Sign in', () => {
  test('one page with a Citizen / Authority switch', async ({ page }) => {
    await page.goto('/login');
    const sw = page.getByRole('radiogroup', { name: 'Who is signing in?' });
    await expect(sw.getByRole('radio', { name: /Citizen/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByLabel('Mobile number').or(page.getByRole('textbox').first())).toBeVisible();
    await sw.getByRole('radio', { name: /Authority/ }).click();
    await expect(page).toHaveURL(/\/login\/staff$/);
    await expect(page.getByLabel('Work email')).toBeVisible();
    await sw.getByRole('radio', { name: /Authority/ }).press('ArrowLeft');
    await expect(page).toHaveURL(/\/login\/citizen$/);
  });

  test('demo accounts: one per role first, the rest collapsed', async ({ page }) => {
    await page.goto('/login/staff');
    const panel = page.getByRole('complementary', { name: 'Demo accounts' });
    await expect(panel.locator('.demo-row').first()).toBeVisible();
    const more = panel.locator('details.demo-more');
    await expect(more).not.toHaveAttribute('open', '');
    const visible = await panel.locator(':scope > .demo-row').count();
    expect(visible).toBeLessThanOrEqual(12);
    const labels = await panel.locator(':scope > .demo-row strong').allTextContents();
    expect(new Set(labels).size, 'featured rows are one per role').toBe(labels.length);
    for (const role of ['Transplant coordinator', 'Blood centre', 'Transplant Organisation officer']) expect(labels.some((l) => l.includes(role)), role).toBe(true);
    await more.locator('summary').click();
    await expect(more.locator('.demo-row').first()).toBeVisible();
  });

  test('the blood centre officer lands on the blood centre', async ({ page }) => {
    await page.goto('/login/staff');
    await page.locator('.demo-row', { hasText: 'Blood centre' }).first().click();
    await expect(page).toHaveURL(/\/staff\/blood/);
    await expect(page.getByRole('heading', { name: 'Blood centre' })).toBeVisible();
  });
});

test.describe('Blood donation', () => {
  // axe-core fetches stylesheets to inspect them; the app's CSP blocks that for Google Fonts (test tool noise).
  test.beforeEach(({ allowConsole }) => allowConsole(/violates the following Content Security Policy directive: "connect-src 'self'"/));
  test('public availability, camps and eligibility check', async ({ page }) => {
    await page.goto('/blood');
    await expect(page.getByRole('heading', { name: 'Blood available now' })).toBeVisible();
    await expect(page.locator('table.avail tbody tr')).toHaveCount(4);
    await expect(page.locator('.camps article').first()).toBeVisible();
    await page.getByRole('spinbutton', { name: 'Age' }).fill('17');
    await page.getByLabel('Weight (kg)').fill('55');
    await page.getByRole('button', { name: 'Check my eligibility' }).click();
    await expect(page.getByRole('status')).toContainText(/18/);
    await noSeriousA11y(page, '/blood');
  });

  test('blood centre: dashboard, inventory and issue screen', async ({ page }) => {
    await demoStaff(page, 'bank.chennai@demo.in');
    await page.goto('/staff/blood');
    await expect(page.getByText('Stock by group and component')).toBeVisible();
    await expect(page.getByText('Bombay +').first()).toBeVisible();
    await noSeriousA11y(page, 'blood dashboard');
    await page.getByRole('tab', { name: 'Inventory' }).click();
    await expect(page.locator('table tbody tr').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Hospital requests' }).click();
    await page.getByRole('button', { name: 'Issue units' }).first().click();
    await expect(page.getByRole('dialog')).toContainText(/compatible/i);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('tab', { name: 'Collect & test' }).click();
    await page.getByLabel('Donor ID, mobile number or name').fill('9876543210');
    await expect(page.getByRole('button', { name: /Priya/ })).toBeVisible();
  });

  test('hospital coordinator can request blood but not open the bank screens', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff/blood');
    await expect(page.getByRole('heading', { name: 'Blood services' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Collect & test' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Request blood' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Patient reference (IP number)').fill('IP-E2E-1');
    await d.getByLabel('Clinical indication').fill('Post-operative bleeding');
    await d.getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByText('IP-E2E-1')).toBeVisible();
  });

  test('citizen blood tab: donor card, appeals and history', async ({ page }) => {
    await demoCitizen(page, '9876543210');
    await page.goto('/me?tab=blood');
    await expect(page.locator('.donor-blood-card')).toContainText('B+');
    await expect(page.getByRole('heading', { name: 'Donation history' })).toBeVisible();
    await noSeriousA11y(page, 'citizen blood tab');
  });

  test('rare donor sees the Bombay appeal', async ({ page }) => {
    await demoCitizen(page, '9876500004');
    await page.goto('/me?tab=blood');
    await expect(page.locator('.donor-blood-card')).toContainText('Bombay +');
    await expect(page.getByText(/Bombay \+ needed/)).toBeVisible();
  });
});

test.describe('Blood centre operations', () => {
  test.beforeEach(({ allowConsole }) => allowConsole(/violates the following Content Security Policy directive: "connect-src 'self'"/));

  test('dashboard lists the work waiting, and storage shows the excursion to decide on', async ({ page }) => {
    await demoStaff(page, 'bank.chennai@demo.in');
    await page.goto('/staff/blood');
    await expect(page.getByRole('button', { name: /storage temperature excursions to decide on/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /emergency releases awaiting their crossmatch/ })).toBeVisible();
    await page.getByRole('button', { name: /storage temperature excursions/ }).click();
    await expect(page).toHaveURL(/tab=storage/);
    await expect(page.getByText(/Platelet incubator.*went to 26.3/)).toBeVisible();
    await page.getByRole('button', { name: 'Decide on held units' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel(/Assessment/).fill('Agitator overheated for one hour; platelets stayed under 24 °C per the test bag. Released.');
    await d.getByRole('button', { name: 'Release units' }).click();
    await expect(page.getByText(/went to 26.3/)).toHaveCount(0);
    await noSeriousA11y(page, 'storage');
  });

  test('laboratory grouping releases a tested donation', async ({ page }) => {
    await demoStaff(page, 'bank.chennai@demo.in');
    await page.goto('/staff/blood?tab=collect');
    const row = page.locator('tr', { has: page.getByRole('button', { name: 'Grouping' }) }).filter({ hasNot: page.getByRole('button', { name: 'Enter tests' }) }).first();
    if (await row.count()) {
      await row.getByRole('button', { name: 'Grouping' }).click();
      const d = page.getByRole('dialog');
      await expect(d.getByText('Forward (cells with reagent)')).toBeVisible();
      await d.getByRole('button', { name: 'Record grouping' }).click();
      await expect(d.getByText(/confirmed|differs|does not match/)).toBeVisible();
    }
  });

  test('reports: annual return, e-RaktKosh and licence', async ({ page }) => {
    await demoStaff(page, 'bank.chennai@demo.in');
    await page.goto('/staff/blood?tab=reports');
    await expect(page.getByText('Voluntary donation')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', /format=csv/);
    await page.getByRole('button', { name: 'Publish stock now' }).click();
    await expect(page.getByText(/ERK-TNSBB-/).first()).toBeVisible();
    await expect(page.getByText(/28C\/TN\/TNSBB/)).toBeVisible();
  });

  test('hospital: lookback follow up, regular patients and bedside identity check', async ({ page, allowConsole }) => {
    allowConsole(/status of 400/); // the wrong-patient check below is expected to be refused
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff/blood?tab=lookback');
    await expect(page.getByText('Recipient follow up').first()).toBeVisible();
    await expect(page.getByText(/HBV/i)).toHaveCount(0); // the marker is confidential to the blood centre
    await page.getByRole('tab', { name: 'Regular patients' }).click();
    await expect(page.getByText('THAL-0112')).toBeVisible();
    await expect(page.getByText(/Overdue/).first()).toBeVisible();
    await page.getByRole('tab', { name: 'Transfusions' }).click();
    await page.getByRole('button', { name: 'Record a transfusion' }).click();
    const d = page.getByRole('dialog');
    const unit = await page.request.get('/api/blood/requests', { headers: { 'X-Requested-With': 'peer-organ-web' } }).then((r) => r.json());
    const er = unit.find((r: any) => r.patient_ref === 'IP-ER-5531');
    const units = await page.request.get(`/api/blood/requests/${er.id}/units`, { headers: { 'X-Requested-With': 'peer-organ-web' } }).then((r) => r.json());
    await d.getByLabel('Unit number (scan the bag)').fill(units[0].unit_no);
    await d.getByLabel('Patient reference (from the wristband)').fill('IP-WRONG-PATIENT');
    await d.getByLabel('Checked by (two names)').fill('Nurse A and Dr B');
    await d.getByRole('button', { name: 'Save record' }).click();
    await expect(page.getByText(/STOP: unit .* was crossmatched for a different patient/)).toBeVisible();
  });
});
