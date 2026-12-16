import { test, expect } from '@playwright/test';
import { clearAuthLimits, newCredentials, signUp } from './support';

test('signing up through the form opens the desktop', async ({ page }) => {
  const user = newCredentials('signup');
  await clearAuthLimits();
  await page.goto('/signup');
  await page.getByPlaceholder('Your Name').fill(user.displayName);
  await page.getByPlaceholder('yourhandle').fill(user.username);
  await page.getByPlaceholder('you@example.com').fill(user.email);
  await page.getByPlaceholder('••••••••').fill(user.password);
  await page.getByRole('button', { name: /create account|sign up/i }).click();
  await expect(page).toHaveURL(/\/desktop$/);
  await expect(page.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible();
});

test('logging in, a wrong password and signing out', async ({ page, browser }) => {
  // The account is made in another browser, so this one starts signed out
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const user = await signUp(other.request, 'login');
  await other.close();

  await page.goto('/desktop');
  await expect(page).toHaveURL(/\/login\?from=%2Fdesktop$/);

  await page.getByPlaceholder('you@example.com').fill(user.email);
  await page.getByPlaceholder('••••••••').fill('not-the-password');
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page.getByText(/invalid|incorrect/i)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  await page.getByPlaceholder('••••••••').fill(user.password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/desktop$/);

  await page.getByRole('button', { name: 'User menu' }).click();
  await expect(page.getByText(user.email)).toBeVisible();
  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/desktop');
  await expect(page).toHaveURL(/\/login/);
});
