import { test, expect } from '@playwright/test';
import { clearAuthLimits, newCredentials, signUp } from './support';

test('signing up through the form opens the desktop', async ({ page }) => {
  const user = newCredentials('signup');
  await clearAuthLimits();
  await page.goto('/signup');
  await page.getByLabel('Your name').fill(user.displayName);
  await page.getByLabel('Username').fill(user.username);
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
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

  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('not-the-password');
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page.getByText(/invalid|incorrect/i)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/desktop$/);

  await page.getByRole('button', { name: 'User menu' }).click();
  await expect(page.getByText(user.email)).toBeVisible();
  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/desktop');
  await expect(page).toHaveURL(/\/login/);
});

test('a sign-in link cannot lead to another site', async ({ page, browser }) => {
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const user = await signUp(other.request, 'from');
  await other.close();

  await page.goto(`/login?from=${encodeURIComponent('https://example.com/login')}`);
  await page.getByLabel('Email').fill(user.email);
  const password = page.getByLabel('Password', { exact: true });
  await password.fill(user.password);

  // What was typed can be checked before sending it
  await page.getByRole('button', { name: 'Show what was typed' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide what was typed' }).click();
  await expect(password).toHaveAttribute('type', 'password');

  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible();
  await expect(page).toHaveURL(/\/desktop$/);
});

test('the sign-up form says what is wrong next to the field', async ({ page }) => {
  await clearAuthLimits();
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Test');
  await page.getByLabel('Username').fill('a b');
  await page.getByLabel('Email').fill('test@example.com');
  await page.getByLabel('Password', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Username')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAccessibleDescription('Password must be at least 8 characters');
  await expect(page).toHaveURL(/\/signup$/);
});
