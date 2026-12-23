import { test, expect, type Page } from '@playwright/test';
import { clearAuthLimits, openDesktop } from './support';

async function openSecurity(page: Page) {
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Security' }).click();
  return settings;
}

test('other devices can be signed out, and the password changed', async ({ page, browser }) => {
  const user = await openDesktop(page);
  const signIn = async (password: string) => {
    await clearAuthLimits();
    const other = await (await browser.newContext()).newPage();
    await other.goto('/login');
    await other.locator('input[type=email]').fill(user.email);
    await other.locator('input[type=password]').fill(password);
    await other.locator('input[type=password]').press('Enter');
    await expect(other.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible();
    return other;
  };

  const laptop = await signIn(user.password);
  const settings = await openSecurity(page);
  const devices = settings.getByRole('region', { name: 'Signed-in devices' }).getByRole('listitem');
  await expect(devices).toHaveCount(2);
  await expect(devices.first()).toContainText('This device');
  await devices.nth(1).getByRole('button', { name: /Sign out/ }).click();
  await expect(devices).toHaveCount(1);
  await expect(laptop).toHaveURL(/\/login/); // at once, without a click there

  const phone = await signIn(user.password);
  const newPassword = `${user.password}-new`;
  const form = settings.getByRole('form', { name: 'Change password' });
  await settings.getByLabel('Current password').fill('wrong');
  await settings.getByLabel(/^New password/).fill(newPassword);
  await settings.getByLabel('Repeat new password').fill(newPassword);
  await settings.getByRole('button', { name: 'Change password' }).click();
  await expect(form.getByRole('alert')).toContainText('current password is not correct');
  await settings.getByLabel('Current password').fill(user.password);
  await settings.getByRole('button', { name: 'Change password' }).click();
  await expect(form.getByRole('status')).toContainText('Password changed. Signed out 1 other device');
  await expect(phone).toHaveURL(/\/login/);

  await signIn(newPassword);
  await page.reload();
  await expect(page.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible(); // still signed in here
});
