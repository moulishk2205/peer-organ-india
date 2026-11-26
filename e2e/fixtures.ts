import { test as base, expect, type Page, type APIRequestContext } from '@playwright/test';

/**
 * Shared fixtures:
 *  - `consoleErrors`: every test fails if the page logs an unexpected console error or throws.
 *    Tests that deliberately trigger 401/403 responses can call `allowConsole(/pattern/)`.
 *  - helpers for one-click demo sign in (the same path testers use in the UI).
 */
type Fixtures = { allowConsole: (re: RegExp) => void };

export const test = base.extend<Fixtures>({
  allowConsole: [
    async ({ page }, use) => {
      const allowed: RegExp[] = [];
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const t = m.text();
        if (allowed.some((r) => r.test(t))) return;
        errors.push(t);
      });
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      await use((re) => allowed.push(re));
      expect(errors, `Unexpected console errors:\n${errors.join('\n')}`).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

const H = { 'X-Requested-With': 'peer-organ-web' };

export async function demoStaff(page: Page, email: string) {
  const r = await page.request.post('/api/auth/demo-login', { data: { email }, headers: H });
  expect(r.ok(), `demo login ${email}`).toBeTruthy();
}

export async function demoCitizen(page: Page, phone: string) {
  const r = await page.request.post('/api/auth/demo-login', { data: { phone }, headers: H });
  expect(r.ok(), `demo login ${phone}`).toBeTruthy();
}

export async function api<T = any>(req: APIRequestContext, path: string): Promise<T> {
  const r = await req.get(path, { headers: H });
  expect(r.ok(), `GET ${path} → ${r.status()}`).toBeTruthy();
  return r.json();
}

/** Finds the demo coordinator account for a hospital by its display name. */
export async function coordinatorFor(req: APIRequestContext, hospitalName: string): Promise<string> {
  const d = await api<{ staff: { email: string; roles: string[]; org_name: string }[] }>(req, '/api/auth/demo-accounts');
  const c = d.staff.find((s) => s.org_name === hospitalName && s.roles.includes('TRANSPLANT_COORDINATOR'));
  if (!c) throw new Error(`No demo coordinator for ${hospitalName}`);
  return c.email;
}
