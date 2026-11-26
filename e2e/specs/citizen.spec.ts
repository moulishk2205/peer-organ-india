import { test, expect, demoCitizen } from '../fixtures';

test.describe('Citizen dashboards', () => {
  test('pledged donor sees the donor card and a valid certificate', async ({ page }) => {
    await demoCitizen(page, '9876543210');
    await page.goto('/me');
    await expect(page.getByText('ORGAN & TISSUE DONOR')).toBeVisible();
    await expect(page.locator('.donor-card .no')).toHaveText(/TN-PL-\d{4}-\d{6}/);
    const href = await page.getByRole('link', { name: 'Download certificate' }).getAttribute('href');
    const pdf = await page.request.get(href!);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  test('patient sees the journey and hospital updates, never donor identifiers', async ({ page }) => {
    await demoCitizen(page, '9876500001');
    await page.goto('/me');
    await page.getByRole('tab', { name: /kidney journey/i }).click();
    await expect(page.locator('.journey')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'From your hospital' })).toBeVisible();
    await expect(page.getByText('6 month review due').or(page.getByText('6-month review due'))).toBeVisible();
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/TN-DC-\d{4}/); // donor case numbers
    expect(text).not.toMatch(/Suresh Kumar|Selvi Murugan|MRD-|KMI-/); // donor or family identities
    const ov = await (await page.request.get('/api/patient/overview')).text();
    expect(ov).not.toMatch(/donor_name|patient_ref|consenterName|consenterPhone|case_no|pledge_id|donor_hla/);
  });

  test('living donor and donor family dashboards render with their own content', async ({ page }) => {
    await demoCitizen(page, '9876500002');
    await page.goto('/me');
    await expect(page.getByRole('tab', { name: 'My living donation' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your rights' })).toBeVisible();
    await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
    await demoCitizen(page, '9876500003');
    await page.goto('/me');
    await expect(page.getByRole('tab', { name: /family/i })).toBeVisible();
    await expect(page.getByText(/To the family who said yes/)).toBeVisible();
  });

  test('new citizen: OTP sign in, eKYC with Aadhaar, pledge saved', async ({ page }) => {
    await page.goto('/login/citizen');
    await page.getByLabel(/Mobile number/).fill('9000012345');
    await page.getByLabel(/Your name/).fill('Kavya Ramesh');
    await page.getByRole('button', { name: 'Send OTP' }).click();
    const otp = (await page.locator('.alert-box.info b').innerText()).trim();
    expect(otp).toMatch(/^\d{6}$/);
    await page.getByLabel(/6 digit code|6-digit code/i).fill(otp);
    await page.getByRole('button', { name: /Verify/ }).click();
    await expect(page).toHaveURL(/\/me$/);

    await page.getByLabel('Full name (as in Aadhaar)').fill('Kavya Ramesh');
    await page.getByLabel('Date of birth').fill('1996-02-14');
    await page.getByLabel('Aadhaar number').fill('345678901238');
    await page.getByRole('checkbox', { name: /consent to eKYC/i }).check();
    await page.getByRole('button', { name: 'Verify', exact: true }).click();

    await page.getByRole('button', { name: /^Kidney$/ }).click();
    await page.getByRole('button', { name: /^Liver$/ }).click();
    await page.getByLabel('Name', { exact: true }).fill('Ramesh Iyer');
    await page.getByLabel('Relationship').fill('Father');
    await page.getByLabel('Mobile').fill('9000012346');
    await page.getByRole('checkbox', { name: /voluntarily/i }).check();
    const save = page.waitForResponse((r) => r.url().endsWith('/api/pledges') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save pledge' }).click();
    expect((await save).status()).toBe(201);
    await expect(page.getByText('ORGAN & TISSUE DONOR')).toBeVisible();
    await expect(page.locator('.donor-card')).toContainText('Kavya Ramesh');
  });

  test('wrong OTP is rejected with a clear message', async ({ page, allowConsole }) => {
    allowConsole(/401|Unauthorized/);
    await page.goto('/login/citizen');
    await page.getByLabel(/Mobile number/).fill('9000012399');
    await page.getByRole('button', { name: 'Send OTP' }).click();
    const otp = (await page.locator('.alert-box.info b').innerText()).trim();
    const wrong = otp === '000000' ? '111111' : '000000';
    await page.getByLabel(/6 digit code|6-digit code/i).fill(wrong);
    await page.getByRole('button', { name: /Verify/ }).click();
    await expect(page.getByRole('alert')).toContainText(/Incorrect OTP/);
  });
});
