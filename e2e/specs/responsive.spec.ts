import { test, expect, demoStaff, demoCitizen } from '../fixtures';
import type { Page } from '@playwright/test';

const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
];

async function noOverflow(page: Page, label: string) {
  await page.waitForLoadState('networkidle');
  const over = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const offenders = [...document.querySelectorAll('body *')]
      .filter((e) => {
        const s = getComputedStyle(e);
        if (s.position === 'fixed' || s.display === 'none' || s.visibility === 'hidden') return false;
        // content inside horizontally scrollable containers (tables, tab strips) is allowed
        for (let p = e.parentElement; p; p = p.parentElement) {
          const ps = getComputedStyle(p);
          if (ps.overflowX === 'auto' || ps.overflowX === 'scroll' || ps.overflowX === 'hidden') return false;
        }
        return e.getBoundingClientRect().right > w + 1;
      })
      .slice(0, 5)
      .map((e) => `${e.tagName}.${String((e as HTMLElement).className).slice(0, 40)}`);
    return { scroll: document.documentElement.scrollWidth > w + 1, offenders };
  });
  expect(over, `${label} overflows horizontally`).toEqual({ scroll: false, offenders: [] });
}

for (const s of SIZES) {
  test.describe(`${s.name} ${s.width}x${s.height}`, () => {
    test.use({ viewport: { width: s.width, height: s.height } });

    test('public pages fit and the primary action is in the first screen', async ({ page }) => {
      for (const path of ['/', '/learn', '/transparency', '/login/staff', '/login/citizen', '/hospitals/apply', '/privacy']) {
        await page.goto(path);
        await noOverflow(page, path);
      }
      await page.goto('/');
      const cta = page.locator('.hero2 .hero2-cta a.pbtn');
      const box = await cta.boundingBox();
      expect(box!.y + box!.height, 'primary CTA within first viewport').toBeLessThanOrEqual(s.height);
      expect(box!.x + box!.width).toBeLessThanOrEqual(s.width);
    });

    test('signed in pages fit', async ({ page }) => {
      await demoCitizen(page, '9876500001');
      await page.goto('/me');
      await noOverflow(page, '/me');
      await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': 'peer-organ-web' } });
      await demoStaff(page, 'coord.chennai@demo.in');
      for (const path of ['/staff', '/staff/offers', '/staff/recipients', '/staff/compat']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await noOverflow(page, path);
      }
    });
  });
}

test.describe('mobile menu', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('opens full height with staggered links and closes with Escape', async ({ page }) => {
    await page.goto('/');
    const toggle = page.getByRole('button', { name: 'Open menu' });
    await expect(toggle).toBeVisible();
    await toggle.click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(840);
    await expect(menu.getByRole('link', { name: 'Apply to join the network' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-expanded', 'false');
  });
});
