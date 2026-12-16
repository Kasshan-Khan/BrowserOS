import { test, expect } from '@playwright/test';
import { openDesktop } from './support';

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

test('phones get a home screen, full-screen apps and taskbar switching', async ({ page }) => {
  await openDesktop(page, 'phone');
  const home = page.getByRole('region', { name: 'Home screen' });
  const taskbar = page.getByRole('toolbar', { name: 'Taskbar' });
  await expect(home).toBeVisible();

  await home.getByRole('button', { name: /Calculator/ }).tap();
  const calc = page.getByRole('dialog', { name: 'Calculator' });
  await expect(calc).toBeVisible();
  const box = (await calc.boundingBox())!;
  expect(box.x).toBe(0);
  expect(box.width).toBe(375);
  expect(box.height).toBeGreaterThan(700);
  await expect(calc.getByRole('button', { name: 'Maximize' })).toHaveCount(0);

  // Opening another app covers it; the taskbar brings it back to the front
  await taskbar.getByRole('button', { name: 'Home screen' }).tap();
  await home.getByRole('button', { name: /Terminal/ }).tap();
  const terminal = page.getByRole('dialog', { name: 'Terminal' });
  await expect(terminal).toBeVisible();
  await taskbar.getByRole('button', { name: 'Calculator' }).tap();
  await expect(calc).toBeVisible();
  const zOf = (l: typeof calc) => l.evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(await zOf(calc)).toBeGreaterThan(await zOf(terminal));

  // The home button puts every app away
  await taskbar.getByRole('button', { name: 'Home screen' }).tap();
  await expect(calc).toBeHidden();
  await expect(terminal).toBeHidden();
  await expect(home).toBeVisible();
});
