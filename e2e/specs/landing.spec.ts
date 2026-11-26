import { test, expect } from '../fixtures';

test.describe('Landing page', () => {
  test('has title, description and social tags', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Peer Organ India/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /transplant/i);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /.+/);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', '/og-image.png');
    const og = await page.request.get('/og-image.png');
    expect(og.status()).toBe(200);
    expect(og.headers()['content-type']).toContain('image/png');
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
  });

  test('one primary call to action above the fold', async ({ page }) => {
    await page.goto('/');
    const hero = page.locator('.hero2');
    await expect(hero.getByRole('heading', { level: 1 })).toContainText('Place every donated organ in time');
    const ctas = hero.locator('a.pbtn');
    await expect(ctas).toHaveCount(1);
    await expect(ctas.first()).toHaveText(/Apply to join the network/);
    const box = await ctas.first().boundingBox();
    expect(box!.y + box!.height).toBeLessThan(page.viewportSize()!.height);
    await ctas.first().click();
    await expect(page).toHaveURL(/\/hospitals\/apply$/);
  });

  test('nav anchors scroll to their sections and mark the current item', async ({ page }) => {
    await page.goto('/');
    await page.locator('.pnav .links').getByRole('link', { name: 'FAQ' }).click();
    await expect(page).toHaveURL(/#faq$/);
    await expect(page.locator('#faq')).toBeInViewport();
    await expect(page.locator('.pnav .links').getByRole('link', { name: 'FAQ' })).toHaveAttribute('aria-current', 'page');
  });

  test('FAQ items expand and collapse', async ({ page }) => {
    await page.goto('/#faq');
    const first = page.locator('.faq-item').first();
    await expect(page.locator('.faq-item')).toHaveCount(8);
    await expect(first.locator('p')).toBeHidden();
    await first.locator('summary').click();
    await expect(first.locator('p')).toBeVisible();
    await first.locator('summary').click();
    await expect(first.locator('p')).toBeHidden();
  });

  test('tagline lights up word by word while scrolling', async ({ page }) => {
    await page.goto('/');
    const tagline = page.locator('.tagline');
    await expect(tagline).toHaveAccessibleName('Every organ has a clock. Every patient has a place in line. We protect both.');
    const lit = () => page.locator('.tagline .tw.on').count();
    expect(await lit()).toBeLessThan(await page.locator('.tagline .tw').count());
    await tagline.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 400);
    await expect.poll(lit).toBeGreaterThan(0);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(lit).toBe(await page.locator('.tagline .tw').count());
  });

  test('footer legal links resolve to real pages', async ({ page }) => {
    await page.goto('/');
    await page.locator('.pfoot').getByRole('link', { name: 'Privacy policy' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
    await expect(page).toHaveTitle(/Privacy policy/);
    await page.locator('.pfoot').getByRole('link', { name: 'Terms of use' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible();
  });

  test('unknown pages show the branded 404 with a way back', async ({ page }) => {
    await page.goto('/no/such/page');
    await expect(page.getByRole('heading', { name: 'This page has flatlined.' })).toBeVisible();
    await page.getByRole('link', { name: 'Back to home' }).click();
    await expect(page).toHaveURL('http://localhost:4100/');
  });

  test('skip link moves focus to main content', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await expect(page.locator('#main')).toHaveCount(1);
  });
});

test.describe('Organ journey opening', () => {
  const scrollToUnit = (page: import('@playwright/test').Page, u: number) =>
    page.evaluate((u) => {
      const el = document.querySelector<HTMLElement>('.oj')!, st = document.querySelector<HTMLElement>('.oj-stage')!;
      window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + (u / 11.2) * (el.offsetHeight - st.offsetHeight));
    }, u);
  const opacity = (page: import('@playwright/test').Page, sel: string) => page.locator(sel).evaluate((e) => Number(getComputedStyle(e).opacity));

  test('chapters follow the scroll in both directions, with live counts', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.oj canvas')).toHaveCount(2);
    expect(await opacity(page, '[data-ch="kidney"]')).toBeLessThan(0.05);
    await scrollToUnit(page, 3.8);
    await expect.poll(() => opacity(page, '[data-ch="kidney"]')).toBeGreaterThan(0.95);
    await expect.poll(() => opacity(page, '.hero2')).toBeLessThan(0.05);
    await expect(page.locator('[data-ch="kidney"] .oj-live')).toContainText(/waiting for a kidney/);
    await scrollToUnit(page, 10.6);
    await expect.poll(() => opacity(page, '[data-ch="finale"]')).toBeGreaterThan(0.95);
    await expect(page.getByRole('heading', { name: 'One donor. Up to eight lives.' })).toBeVisible();
    // and back again
    await scrollToUnit(page, 0);
    await expect.poll(() => opacity(page, '.hero2')).toBeGreaterThan(0.95);
    expect(await opacity(page, '[data-ch="finale"]')).toBeLessThan(0.05);
  });

  test('keyboard focus inside a hidden chapter scrolls it into view', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Pledge to donate your organs' }).first().focus();
    await expect.poll(() => opacity(page, '[data-ch="finale"]')).toBeGreaterThan(0.95);
  });
});

test.describe('Organ journey with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('shows a still sequence with no pinned stage or canvas', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.oj-still')).toBeVisible();
    await expect(page.locator('.oj, .oj-still canvas')).toHaveCount(0);
    await expect(page.locator('.oj-still-ch')).toHaveCount(4);
    await expect(page.locator('.hero2 a.pbtn')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Thirty six hours, and the longest line.' })).toBeVisible();
  });
});
