import { test, expect, type Page } from '@playwright/test';
import { api, clearAuthLimits, newCredentials } from './support';

async function tryIt(page: Page) {
  await clearAuthLimits();
  await page.goto('/login');
  await page.getByRole('button', { name: 'Try it without an account' }).click();
  await expect(page.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible();
}

test('a guest tries the desktop and keeps it as an account', async ({ page }) => {
  await tryIt(page);
  await expect(page.getByRole('region', { name: 'Desktop files' }).getByText('guess.py')).toBeVisible();
  await expect(page.getByText('clock.html')).toBeVisible();

  // The welcome document is made on the server; the editor must understand it
  await page.getByText('Start here.bdoc').dblclick();
  const doc = page.getByRole('dialog', { name: 'Start here' });
  await expect(doc.getByRole('heading', { level: 1, name: 'Welcome to BrowserOS' })).toBeVisible();
  await expect(doc.getByRole('checkbox')).toHaveCount(5);
  await doc.getByRole('checkbox').first().click();
  await expect(doc.getByRole('checkbox').first()).toBeChecked();
  await expect.poll(async () => {
    const [node] = (await api<{ nodes: any[] }>(page, 'GET', '/api/fs?q=Start')).nodes;
    return JSON.parse((await api<{ node: { content: string } }>(page, 'GET', `/api/fs/${node.id}`)).node.content).text;
  }, { timeout: 15_000 }).toContain('[x] Open guess.py');

  await page.getByRole('button', { name: /Keep my desktop/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Keep my desktop' });
  const user = newCredentials('guest');
  await dialog.getByLabel('Display name').fill(user.displayName);
  await dialog.getByLabel('Username').fill('a b');
  await dialog.getByLabel('Email').fill(user.email);
  await dialog.getByLabel('Password').fill(user.password);
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(dialog.getByText('Username can only contain letters')).toBeVisible();
  await dialog.getByLabel('Username').fill(user.username);
  await dialog.getByRole('button', { name: 'Create account' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('toolbar', { name: 'Taskbar' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Keep my desktop/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Desktop files' }).getByText('guess.py')).toBeVisible();

  // It is a normal account now: sign in from somewhere else
  const elsewhere = await page.context().browser()!.newContext();
  const res = await elsewhere.request.post('/api/auth/login', { data: { email: user.email, password: user.password } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await elsewhere.close();
});

test('signing out asks first and then deletes the guest desktop', async ({ page }) => {
  await tryIt(page);
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await page.getByRole('button', { name: 'User menu' }).click();
  page.once('dialog', (d) => d.dismiss());
  await signOut.click();
  await expect(signOut).toBeVisible();
  expect((await page.request.get('/api/auth/me')).status()).toBe(200);

  page.once('dialog', (d) => d.accept());
  await signOut.click();
  await expect(page).toHaveURL(/\/login/);
});
