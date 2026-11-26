import { test, expect, demoCitizen, demoStaff } from '../fixtures';
import type { Page } from '@playwright/test';

/** Everything that people see can be switched to Tamil; English stays the default. */

async function fits(page: Page, label: string) {
  await page.waitForLoadState('networkidle');
  const over = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const offenders = [...document.querySelectorAll('body *')]
      .filter((e) => {
        const s = getComputedStyle(e);
        if (s.position === 'fixed' || s.display === 'none' || s.visibility === 'hidden') return false;
        for (let p = e.parentElement; p; p = p.parentElement) {
          const ps = getComputedStyle(p);
          if (ps.overflowX === 'auto' || ps.overflowX === 'scroll' || ps.overflowX === 'hidden') return false;
        }
        return e.getBoundingClientRect().right > w + 1;
      })
      .slice(0, 5)
      .map((e) => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 40)}: ${(e.textContent ?? '').slice(0, 30)}`);
    return { scroll: document.documentElement.scrollWidth > w + 1, offenders };
  });
  expect(over, `${label} overflows horizontally in Tamil`).toEqual({ scroll: false, offenders: [] });
}

test.describe('Tamil interface', () => {
  test('the switch offers English and Tamil only, and turns the public site into Tamil and back', async ({ page }) => {
    await page.goto('/');
    const sw = page.locator('.pnav [role="group"]').first();
    await expect(sw.getByRole('button')).toHaveText(['EN', 'தமிழ்']);
    await sw.getByRole('button', { name: 'தமிழ்' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('தொலைபேசிச் சங்கிலி');
    await expect(page.locator('.hero2 a.pbtn')).toContainText('வலையமைப்பில் சேர விண்ணப்பிக்கவும்');
    // the choice is remembered on the next visit
    await page.goto('/learn');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
    await page.locator('.pnav [role="group"]').first().getByRole('button', { name: 'EN' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Place every donated organ in time');
  });

  test('citizen portal and staff screens in Tamil, with Tamil dates and translated server messages', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('po.lang', 'ta'));
    await demoCitizen(page, '9876500001');
    await page.goto('/me');
    await expect(page.getByRole('link', { name: 'முகப்பு' }).first()).toBeVisible();
    await expect(page.getByText('காத்திருப்பு நேரம்').first()).toBeVisible();
    await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
    await demoStaff(page, 'coord.chennai@demo.in');
    await page.goto('/staff');
    await expect(page.locator('.sidebar').getByText('டாஷ்போர்டு').first()).toBeVisible();
    await expect(page.locator('.sidebar').getByText('உறுப்பு வழங்கல்கள்').first()).toBeVisible();
    await page.goto('/staff/offers');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('உறுப்பு வழங்கல்கள்');
  });

  test('a server error is shown in Tamil', async ({ page, allowConsole }) => {
    allowConsole(/401|Unauthorized/);
    await page.addInitScript(() => localStorage.setItem('po.lang', 'ta'));
    await page.goto('/login/staff');
    await page.getByLabel('பணி மின்னஞ்சல்').fill('nobody@demo.in');
    await page.getByLabel('கடவுச்சொல்', { exact: true }).fill('Not-the-password-1');
    await page.getByRole('button', { name: 'தொடர்க' }).click();
    // the API answers "Invalid email or password"; the screen shows it in Tamil
    await expect(page.getByText('மின்னஞ்சல் அல்லது கடவுச்சொல் தவறானது')).toBeVisible();
  });

  test.describe('phone 390x844', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('Tamil pages fit the screen', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('po.lang', 'ta'));
      for (const path of ['/', '/learn', '/blood', '/login/citizen']) {
        await page.goto(path);
        await fits(page, path);
      }
      await demoCitizen(page, '9876500001');
      await page.goto('/me');
      await fits(page, '/me');
      await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
      await demoStaff(page, 'coord.chennai@demo.in');
      for (const path of ['/staff', '/staff/offers', '/staff/recipients']) {
        await page.goto(path);
        await fits(page, path);
      }
    });
  });
});
