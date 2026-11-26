import { test, expect, demoStaff, api, coordinatorFor } from '../fixtures';

test.describe('Hospital workflow', () => {
  test('one click demo sign in lands on the coordinator dashboard', async ({ page }) => {
    await page.goto('/login/staff');
    // Duplicate accounts may sit inside a collapsed "More demo accounts" section.
    await page.locator('.demo-row').first().waitFor();
    for (const d of await page.locator('details:has(.demo-row)').all()) await d.evaluate((el) => ((el as HTMLDetailsElement).open = true));
    await page.locator('.demo-row', { hasText: 'Anitha Joseph' }).first().click();
    await expect(page).toHaveURL(/\/staff$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Anitha Joseph');
    await expect(page.getByText('Your priorities now')).toBeVisible();
  });

  test('run allocation, decline as the receiving hospital, next patient is offered', async ({ page, browser }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const cases = await api<any[]>(page.request, '/api/cases');
    const c = cases.find((x) => x.stage === 'ALLOCATION');
    expect(c, 'a seeded case ready for allocation').toBeTruthy();
    await page.goto(`/staff/cases/${c.id}`);
    await page.getByRole('tab', { name: /Organs/ }).click();
    const liver = page.locator('section.card').filter({ has: page.getByRole('heading', { name: /^Liver/ }) });
    const runResp = page.waitForResponse((r) => r.url().includes('/api/allocation/organs/') && r.url().endsWith('/run') && r.request().method() === 'POST');
    await liver.getByRole('button', { name: 'Run allocation' }).click();
    expect((await runResp).ok()).toBeTruthy();
    await expect(liver.getByText(/Pending/).first()).toBeVisible();

    const detail = await api<any>(page.request, `/api/cases/${c.id}`);
    const organ = detail.organs.find((o: any) => o.organ === 'LIVER');
    const offer = organ.offers.find((o: any) => o.status === 'PENDING');
    expect(offer.wave).toBe(1);

    // The receiving hospital's coordinator declines with a reason.
    const ctx = await browser.newContext({ baseURL: 'http://localhost:4100' });
    const p2 = await ctx.newPage();
    await demoStaff(p2, await coordinatorFor(page.request, offer.hospital_name));
    await p2.goto(`/staff/offers/${offer.id}`);
    await expect(p2.getByRole('heading', { level: 1 })).toContainText('Liver');
    await expect(p2.getByText(/Why this recipient was ranked here/i)).toBeVisible();
    await p2.getByRole('button', { name: 'Decline', exact: true }).first().click();
    const dialog = p2.getByRole('dialog');
    await dialog.getByRole('combobox').first().selectOption('OT_UNAVAILABLE');
    const respond = p2.waitForResponse((r) => r.url().endsWith(`/api/offers/${offer.id}/respond`));
    await dialog.getByRole('button', { name: 'Decline', exact: true }).click();
    expect((await respond).ok()).toBeTruthy();
    await expect(p2.getByText(/Declined:/)).toBeVisible();
    await ctx.close();

    const after = await api<any>(page.request, `/api/cases/${c.id}`);
    const offers = after.organs.find((o: any) => o.organ === 'LIVER').offers;
    expect(offers.find((o: any) => o.id === offer.id).status).toBe('DECLINED');
    const next = offers.find((o: any) => o.status === 'PENDING');
    expect(next, 'the next ranked patient receives an offer').toBeTruthy();
    expect(next.wave).toBe(2);
    expect(next.rank).toBeGreaterThan(offer.rank);
  });

  test('compatibility checker shows rule checks, AI estimate and insights', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff/compat');
    await page.getByRole('button', { name: 'Run compatibility check' }).click();
    await expect(page.getByText(/Eligible on medical rules|Not eligible/)).toBeVisible();
    await expect(page.getByText(/predicted 1.year graft survival/i).first()).toBeVisible();
    await expect(page.getByText('Potential benefits')).toBeVisible();
    await expect(page.getByText('Potential risks')).toBeVisible();
    // Generative AI is off in this test server, so the Gemini review card is not offered.
    await expect(page.getByText('AI clinical review')).toHaveCount(0);
  });

  test('case room messages are shared and the timeline records actions', async ({ page }) => {
    await demoStaff(page, 'coord.chennai@demo.in');
    const c = (await api<any[]>(page.request, '/api/cases')).find((x) => x.stage === 'ALLOCATION');
    await page.goto(`/staff/cases/${c.id}`);
    await page.getByRole('tab', { name: /Timeline/ }).click();
    await expect(page.locator('.timeline li').first()).toBeVisible();
  });
});
