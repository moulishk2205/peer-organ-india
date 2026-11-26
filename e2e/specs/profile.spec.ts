import { test, expect, demoCitizen, demoStaff } from '../fixtures';

test.describe('Citizen portal and profile', () => {
  test('portal has its own header, impact charts and no public-site menu', async ({ page }) => {
    await demoCitizen(page, '9876500001');
    await page.goto('/me');
    await expect(page.getByRole('navigation', { name: 'Citizen portal' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Apply to join' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Together, across/ })).toBeVisible();
    await expect(page.getByText('people received an organ')).toBeVisible();
    await expect(page.getByRole('img', { name: /Transplants per month/ })).toBeVisible();
  });

  test('Aadhaar is locked; everyday details save; a name change goes to the State and is approved', async ({ page }) => {
    await demoCitizen(page, '9876500003');
    await page.goto('/me?tab=profile');
    // This citizen verified with ABHA: link an Aadhaar once, after which it is locked.
    await page.getByLabel('Aadhaar number').fill('456789012341');
    await page.getByLabel(/I consent to Aadhaar e-KYC/).check();
    await page.getByRole('button', { name: 'Verify and link' }).click();
    await expect(page.getByText(/Cannot be changed/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verify and link' })).toHaveCount(0);
    await page.getByLabel('Name', { exact: true }).fill('Selvi Murugan');
    await page.getByLabel('Relationship').fill('Sister');
    await page.getByLabel('Mobile', { exact: true }).fill('9876512399');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Profile saved')).toBeVisible();

    const nameRow = page.locator('.cz-id-row', { hasText: /^Name/ });
    await nameRow.getByRole('button', { name: 'Request change' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Name as on your Aadhaar').fill('Meenakshi Sundar Raj');
    await d.getByLabel(/Why does this need to change/).fill('Spelling of my name was wrong at registration.');
    await d.getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByText(/pending review/)).toBeVisible();

    await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
    await demoStaff(page, 'sotto@demo.in');
    await page.goto('/staff/admin/profile-requests');
    const row = page.locator('tr', { hasText: 'Meenakshi Sundar Raj' });
    await row.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve and apply' }).click();
    await expect(page.getByText('Change applied and the person notified')).toBeVisible();

    await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
    await demoCitizen(page, '9876500003');
    await page.goto('/me?tab=profile');
    await expect(page.locator('.cz-id-row', { hasText: /^Name/ })).toContainText('Meenakshi Sundar Raj');
  });
});

test.describe('Staff profile', () => {
  test('opened from the bottom of the side panel; a change is approved by the hospital administrator', async ({ page, allowConsole }) => {
    allowConsole(/status of 401/); // signing out mid-test leaves the open page polling once
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff');
    const card = page.locator('a.side-profile');
    await expect(card).toContainText('Anitha Joseph');
    await expect(card).toBeInViewport();
    await card.click();
    await expect(page.getByRole('heading', { name: 'My profile' })).toBeVisible();
    await expect(page.getByText('Your hospital administrator approves changes to these details.')).toBeVisible();
    await page.locator('.cz-id-row', { hasText: /^Designation/ }).getByRole('button', { name: 'Request change' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('New designation').fill('Head of Transplant Coordination');
    await d.getByLabel(/Why does this need to change/).fill('New role from this month, per hospital order 44/2026.');
    await d.getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByText(/waiting for approval/)).toBeVisible();

    await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
    await demoStaff(page, 'admin.chennai@demo.in');
    await page.goto('/staff/admin/profile-requests');
    const row = page.locator('tr', { hasText: 'Head of Transplant Coordination' });
    await expect(row.getByText('Staff')).toBeVisible();
    await row.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve and apply' }).click();
    await expect(page.getByText('Change applied and the person notified')).toBeVisible();
  });
});
