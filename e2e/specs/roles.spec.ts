import { test, expect, demoStaff } from '../fixtures';

/** Each role sees only the menu items it may use (permissions are also enforced by the API). */
const CASES: { email: string; has: string[]; hasNot: string[] }[] = [
  { email: 'icu.salem@demo.in', has: ['Donor cases'], hasNot: ['Organ offers', 'Allocation policy', 'Hospitals', 'Waiting list'] },
  { email: 'coord.chennai@demo.in', has: ['Organ offers', 'Donor cases', 'Waiting list', 'AI compatibility', 'Patient & family updates'], hasNot: ['Allocation policy', 'Hospitals', 'Integrity flags'] },
  { email: 'surgeon.kovai@demo.in', has: ['Organ offers', 'Waiting list'], hasNot: ['Allocation policy', 'Patient & family updates'] },
  { email: 'lab.chennai@demo.in', has: ['Organ offers', 'AI compatibility'], hasNot: ['Hospitals', 'Living donor pairs'] },
  { email: 'logistics.chennai@demo.in', has: ['Live transport board', 'Chain of custody'], hasNot: ['Waiting list', 'Organ offers'] },
  { email: 'admin.chennai@demo.in', has: ['Team & access', 'Audit log', 'Analytics & equity'], hasNot: ['Allocation policy', 'Integrity flags'] },
  { email: 'sotto@demo.in', has: ['Hospitals', 'Allocation policy', 'Integrity flags', 'Audit log', 'Paired exchange'], hasNot: [] },
  { email: 'committee1@demo.in', has: ['Living donor pairs'], hasNot: ['Donor cases', 'Organ offers'] },
];

for (const c of CASES) {
  test(`menu for ${c.email}`, async ({ page }) => {
    await demoStaff(page, c.email);
    await page.goto('/staff');
    const nav = page.getByRole('complementary', { name: 'Main navigation' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    for (const l of c.has) await expect(nav.getByRole('link', { name: l, exact: false }).first(), `${c.email} should see ${l}`).toBeVisible();
    for (const l of c.hasNot) await expect(nav.getByRole('link', { name: l }), `${c.email} must not see ${l}`).toHaveCount(0);
  });
}

test('API enforces the same boundary even if a page is opened directly', async ({ page, allowConsole }) => {
  allowConsole(/403|Forbidden/);
  await demoStaff(page, 'icu.salem@demo.in');
  const r = await page.request.get('/api/policy/versions');
  expect(r.status()).toBe(403);
  // Opening an admin page by URL shows a permission error instead of data.
  await page.goto('/staff/admin/audit');
  await expect(page.getByText(/do not have permission/i)).toBeVisible();
});
