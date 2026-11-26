import { test, expect, demoStaff, demoCitizen, api } from '../fixtures';

test.describe('Security in the UI', () => {
  test('staff pages redirect to sign in when not authenticated', async ({ page }) => {
    await page.goto('/staff/offers');
    await expect(page).toHaveURL(/\/login(\/staff)?\?.*next=%2Fstaff%2Foffers/);
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
  });

  test('citizens cannot open the staff workspace', async ({ page, allowConsole }) => {
    allowConsole(/401|403/);
    await demoCitizen(page, '9876543210');
    await page.goto('/staff');
    await expect(page).not.toHaveURL(/\/staff$/);
    expect((await page.request.get('/api/recipients')).status()).toBe(403);
  });

  test('a script in a case room message is shown as text, never executed', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const c = (await api<any[]>(page.request, '/api/cases')).find((x) => x.stage === 'ALLOCATION');
    let dialogs = 0;
    page.on('dialog', async (d) => {
      dialogs++;
      await d.dismiss();
    });
    await page.goto(`/staff/cases/${c.id}`);
    await page.getByRole('tab', { name: /Case room/ }).click();
    const payload = `<img src=x onerror="alert('xss')"><script>alert('xss2')</script>`;
    const box = page.getByRole('textbox').last();
    await box.fill(payload);
    const sent = page.waitForResponse((r) => r.url().endsWith('/messages') && r.request().method() === 'POST');
    await page.getByRole('button', { name: /Send/ }).click();
    expect((await sent).status()).toBe(201);
    await expect(page.getByText(payload)).toBeVisible();
    expect(await page.locator('.chat img').count()).toBe(0);
    expect(dialogs).toBe(0);
  });

  test('API rejects requests without the anti-CSRF header', async ({ playwright }) => {
    const raw = await playwright.request.newContext({ baseURL: 'http://localhost:4100' });
    const r = await raw.post('/api/auth/demo-login', { data: { email: 'coord.chennai@demo.in' } });
    expect(r.status()).toBe(403);
    await raw.dispose();
  });

  test('session cookie is HttpOnly and SameSite', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const cookie = (await page.context().cookies()).find((c) => c.name === 'po_sid');
    expect(cookie).toBeTruthy();
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.sameSite).toBe('Lax');
  });

  test('security headers are present', async ({ page }) => {
    const r = await page.request.get('/');
    const h = r.headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-powered-by']).toBeUndefined();
  });
});
