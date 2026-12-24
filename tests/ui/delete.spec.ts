import { test, expect, type Page } from '@playwright/test';
import { api, clearAuthLimits, desktopFolder, openDesktop } from './support';

const file = (page: Page, parentId: string | null, name: string, content = 'x') =>
  api(page, 'POST', '/api/fs', { name, type: 'FILE', content, ...(parentId ? { parentId } : {}) });

const undo = (page: Page) => page.getByRole('alert').getByRole('button', { name: 'Undo' }).last().click();

test('files on the desktop are deleted with the menu or the Delete key', async ({ page }) => {
  await openDesktop(page);
  const desktop = await desktopFolder(page);
  await file(page, desktop.id, 'plan.txt');
  await file(page, desktop.id, 'old.txt');
  const files = page.getByRole('region', { name: 'Desktop files' });

  await files.getByText('plan.txt').click({ button: 'right' });
  await expect(page.getByRole('button', { name: 'Open', exact: false }).filter({ hasText: /Open$/ })).toBeVisible();
  await expect(page.getByText('Reset Layout')).toHaveCount(0); // that is the menu of the desktop
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(files.getByText('plan.txt')).toHaveCount(0);
  await expect(files.getByText('old.txt')).toBeVisible();
  await undo(page);
  await expect(files.getByText('plan.txt')).toBeVisible();

  await files.getByText('old.txt').click();
  await page.keyboard.press('Delete');
  await expect(files.getByText('old.txt')).toHaveCount(0);
  await expect(files.getByText('plan.txt')).toBeVisible();
});

test('the lists in the apps have a delete button', async ({ page }) => {
  await openDesktop(page);
  await file(page, null, 'budget.csv', 'a,1');
  await file(page, null, 'sketch.bdraw', '');
  await file(page, null, 'main.py', 'print(1)');
  await file(page, null, 'other.py', 'print(2)');

  for (const [app, name] of [['Sheets', 'budget'], ['Paint', 'sketch']]) {
    await page.getByText(app, { exact: true }).first().dblclick();
    const win = page.getByRole('dialog', { name: app });
    await win.getByRole('button', { name: `Delete ${name}` }).click();
    await expect(win.getByText(name, { exact: true })).toHaveCount(0);
    await undo(page);
    await expect(win.getByText(name, { exact: true })).toBeVisible();
    await win.getByRole('button', { name: 'Close' }).click();
  }

  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'File Explorer' }).click();
  await page.getByRole('dialog', { name: 'File Explorer' }).getByText('main.py').dblclick();
  const files = page.getByRole('navigation', { name: 'Files' });
  await files.getByRole('button', { name: 'Delete other.py' }).click();
  await expect(files.getByText('other.py')).toHaveCount(0);
  await expect(files.getByText('main.py')).toBeVisible();
});

test('an account is deleted in Settings, with the password', async ({ page }) => {
  const user = await openDesktop(page, 'leaving');
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Account' }).click();
  await settings.getByRole('button', { name: 'Delete account…' }).click();

  const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
  await dialog.getByLabel('Your password').fill('not-the-password');
  await dialog.getByRole('button', { name: 'Delete for good' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Your password is not correct');
  await dialog.getByLabel('Your password').fill(user.password);
  await dialog.getByRole('button', { name: 'Delete for good' }).click();

  await expect(page).toHaveURL(/\/login\?deleted=1$/);
  await expect(page.getByRole('status')).toHaveText('Your desktop and everything on it was deleted.');
  await clearAuthLimits();
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(/invalid|incorrect/i)).toBeVisible();
});

test('a guest deletes the desktop without a password', async ({ page }) => {
  await clearAuthLimits();
  await page.goto('/login');
  await page.getByRole('button', { name: 'Try it without an account' }).click();
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: 'Account' }).click();
  await settings.getByRole('button', { name: 'Delete desktop…' }).click();
  await page.getByRole('dialog', { name: 'Delete this desktop?' }).getByRole('button', { name: 'Delete for good' }).click();
  await expect(page).toHaveURL(/\/login\?deleted=1$/);
});
