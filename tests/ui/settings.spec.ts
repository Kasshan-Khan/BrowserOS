import { test, expect, type Page } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

async function openSettings(page: Page, section: string) {
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('button', { name: section }).click();
  return settings;
}

test('a picture becomes the wallpaper and stays it', async ({ page }) => {
  await openDesktop(page);
  const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const { node } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'dot.png', type: 'FILE', content: dot, mimeType: 'image/png' });
  const explorer = await openExplorer(page);
  await explorer.getByText('dot.png', { exact: true }).click({ button: 'right' });
  await explorer.getByRole('button', { name: 'Use as wallpaper' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Wallpaper changed' })).toBeVisible();
  const desktop = page.getByRole('main', { name: 'Desktop' });
  await expect(desktop).toHaveCSS('background-image', new RegExp(`/api/fs/${node.id}/download`));
  await page.reload();
  await expect(desktop).toHaveCSS('background-image', new RegExp(`/api/fs/${node.id}/download`));

  const settings = await openSettings(page, 'Appearance');
  await expect(settings.getByRole('img', { name: 'Current wallpaper' })).toBeVisible();
  await settings.getByRole('button', { name: 'Ocean' }).click();
  await expect(desktop).toHaveCSS('background-image', /linear-gradient/);
});

test('the name can be changed, and storage and shortcuts are shown', async ({ page }) => {
  await openDesktop(page);
  await api(page, 'POST', '/api/fs', { name: 'long.txt', type: 'FILE', content: 'x'.repeat(5000) });
  const settings = await openSettings(page, 'Account');
  await settings.getByLabel('Your name, as others see it').fill('Grace');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByRole('status')).toHaveText('Name changed');
  await page.reload();
  await page.getByRole('button', { name: 'User menu' }).click();
  await expect(page.getByRole('toolbar', { name: 'Taskbar' }).getByText('Grace')).toBeVisible();
  await page.mouse.click(700, 60); // anywhere else closes the menu
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);

  const again = page.getByRole('dialog', { name: 'Settings' });
  if (!(await again.isVisible())) await openSettings(page, 'Storage');
  await again.getByRole('button', { name: 'Storage' }).click();
  await expect(again.getByRole('meter', { name: 'Upload space used' })).toHaveAttribute('aria-valuenow', '0');
  await expect(again.getByRole('button', { name: /long\.txt/ })).toBeVisible();
  await again.getByRole('button', { name: 'Keyboard' }).click();
  await expect(again.getByText('Ctrl + Alt + D')).toBeVisible();
});
