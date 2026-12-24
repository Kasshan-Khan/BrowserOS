import { test, expect, type Locator, type Page } from '@playwright/test';
import { api, openDesktop } from './support';

const box = async (el: Locator) => (await el.boundingBox())!;

async function dragTitle(page: Page, win: Locator, x: number, y: number) {
  const from = await box(win);
  await page.mouse.move(from.x + from.width / 2, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 30, from.y + 40, { steps: 3 });
  await page.mouse.move(x, y, { steps: 5 });
}

test('windows snap to the sides of the screen and get their size back', async ({ page }) => {
  await openDesktop(page);
  const { width, height } = page.viewportSize()!;
  await page.getByText('Calculator', { exact: true }).dblclick();
  const win = page.getByRole('dialog', { name: 'Calculator' });
  await expect(win).toBeVisible();
  const before = await box(win);

  await dragTitle(page, win, 0, height / 2);
  await expect(page.getByTestId('snap-preview')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('snap-preview')).toHaveCount(0);
  expect(await box(win)).toEqual({ x: 0, y: 0, width: width / 2, height: height - 48 });

  // Dragged away again
  await dragTitle(page, win, width / 2, 200);
  await page.mouse.up();
  expect((await box(win)).width).toBe(before.width);

  // With the keyboard, and it is still there after a reload
  await page.keyboard.press('Control+Alt+ArrowRight');
  await expect.poll(async () => (await box(win)).x).toBe(width / 2);
  await expect.poll(async () => (await api<{ windows: Array<{ x: number }> }>(page, 'GET', '/api/desktop/windows')).windows[0]?.x).toBe(width / 2);
  await page.reload();
  await expect(win).toBeVisible();
  expect((await box(win)).x).toBe(width / 2);
});

test('a maximized window can be restored after a reload', async ({ page }) => {
  await openDesktop(page);
  await page.getByText('Calculator', { exact: true }).dblclick();
  const win = page.getByRole('dialog', { name: 'Calculator' });
  const before = await box(win);
  await win.getByRole('button', { name: 'Maximize' }).click();
  await expect.poll(async () => (await box(win)).width).toBe(page.viewportSize()!.width);
  await expect.poll(async () => (await api<{ windows: Array<{ isMaximized: boolean }> }>(page, 'GET', '/api/desktop/windows')).windows[0]?.isMaximized).toBe(true);
  await page.reload();
  await win.getByRole('button', { name: 'Restore' }).click();
  await expect.poll(async () => box(win)).toEqual(before);
});

test('the launcher finds and opens apps and recent files', async ({ page }) => {
  await openDesktop(page);
  await api(page, 'POST', '/api/fs', { name: 'budget.txt', type: 'FILE', content: '100' });
  const button = page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Launcher' });
  const launcher = page.getByRole('dialog', { name: 'App launcher' });

  await button.click();
  await launcher.getByRole('textbox').fill('calc');
  await page.keyboard.press('Enter');
  await expect(launcher).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Calculator' })).toBeVisible();

  await button.click();
  await launcher.getByRole('button', { name: 'budget.txt' }).click();
  await expect(page.getByRole('dialog', { name: 'budget.txt' }).getByRole('textbox')).toHaveValue('100');

  await button.click();
  await expect(launcher).toBeVisible();
  await page.mouse.click(700, 5);
  await expect(launcher).toHaveCount(0);
});

test('Alt+` switches between windows', async ({ page }) => {
  await openDesktop(page);
  const taskbar = page.getByRole('toolbar', { name: 'Taskbar' });
  await taskbar.getByRole('button', { name: 'File Explorer' }).click();
  await taskbar.getByRole('button', { name: 'Terminal' }).click();
  const z = (name: string) => page.getByRole('dialog', { name }).evaluate((el) => Number(getComputedStyle(el).zIndex));
  await expect(page.getByRole('dialog', { name: 'Terminal' })).toBeVisible();
  expect(await z('Terminal')).toBeGreaterThan(await z('File Explorer'));

  await page.keyboard.down('Alt');
  await page.keyboard.press('Backquote');
  await expect(page.getByRole('listbox', { name: 'Open windows' }).getByRole('option', { selected: true })).toContainText('File Explorer');
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await z('File Explorer')) > (await z('Terminal'))).toBe(true);
});

test('an open desktop that nobody touches sends nothing', async ({ page }) => {
  await openDesktop(page);
  await page.getByText('Calculator', { exact: true }).dblclick();
  await expect(page.getByRole('dialog', { name: 'Calculator' })).toBeVisible();
  await page.waitForTimeout(3000); // the new window is saved, and the event about it has come back
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) sent.push(`${r.method()} ${r.url()}`); });
  await page.waitForTimeout(5000);
  expect(sent).toEqual([]);
});
