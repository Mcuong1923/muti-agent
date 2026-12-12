import { test, expect, devices } from '@playwright/test';

const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 14'];
void _browser;
test.use({ ...iphone, deviceScaleFactor: 1 });

test('logo kênh được tải qua router', async ({ page }) => {
  await page.goto('/?demo&view=2d&lang=vi');
  for (const name of ['claude', 'codex', 'agy']) {
    const result = await page.evaluate(async (logo) => {
      const img = new Image();
      img.src = `/hq-logos/${logo}.svg`;
      await new Promise<void>((resolve) => { img.onload = () => resolve(); img.onerror = () => resolve(); });
      return img.naturalWidth;
    }, name);
    expect(result, name).toBeGreaterThan(0);
  }
});

test('2D 390px: bảng gói nổi trên Tổng quan và đóng được', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('office-tips', 'seen'); });
  await page.goto('/?demo&view=2d&lang=vi&layout=cozy');
  const home = page.locator('#ph-home');
  await expect(home).toBeVisible();
  await page.locator('#btn-plan').click();
  const pop = page.locator('#pop-plan');
  await expect(pop).toBeVisible();
  const close = pop.locator('.ph-close');
  await expect(close).toBeVisible();
  await close.click();
  await expect(pop).toBeHidden();
  await expect(home).toBeVisible();
});
