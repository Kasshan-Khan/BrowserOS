import { test, expect } from '@playwright/test';
import { api, openDesktop } from './support';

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

test('the Trash and the Security page fit on a phone', async ({ page }) => {
  await openDesktop(page, 'phone');
  const { node } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'a rather long file name for a phone.txt', type: 'FILE', content: 'a' });
  await page.request.delete(`/api/fs/${node.id}`, { headers: { Origin: new URL(page.url()).origin } });
  const home = page.getByRole('region', { name: 'Home screen' });
  const fits = (l: ReturnType<typeof page.locator>) => l.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });

  await home.getByRole('button', { name: /Trash/ }).tap();
  const trash = page.getByRole('dialog', { name: 'Trash', exact: true });
  expect(await fits(trash.getByRole('button', { name: 'Delete forever' }))).toBe(true);
  await trash.getByRole('button', { name: 'Restore' }).tap();
  await expect(trash.getByText('The Trash is empty')).toBeVisible();

  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Home screen' }).tap();
  await home.getByRole('button', { name: /Settings/ }).tap();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Security' }).tap();
  await expect(settings.getByText('This device')).toBeVisible();
  expect(await fits(settings.getByRole('button', { name: 'Change password' }))).toBe(true);
});
