import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

type NodeBody = { node: { id: string } };

test('files are copied, cut and pasted with the keyboard, also between windows of folders', async ({ page }) => {
  await openDesktop(page);
  const folder = (await api<NodeBody>(page, 'POST', '/api/fs', { name: 'Archive', type: 'DIRECTORY' })).node;
  await api(page, 'POST', '/api/fs', { name: 'plan.txt', type: 'FILE', content: 'the plan' });
  const explorer = await openExplorer(page);
  const item = (name: string) => explorer.getByText(name, { exact: true });

  // A copy next to the original gets a name of its own, twice
  await item('plan.txt').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(item('plan (copy).txt')).toBeVisible();
  await page.keyboard.press('Control+v');
  await expect(item('plan (copy 2).txt')).toBeVisible();

  // Cut, open the folder with the keyboard, paste
  await item('plan (copy).txt').click();
  await page.keyboard.press('Control+x');
  await item('Archive').click();
  await page.keyboard.press('Enter');
  await expect(explorer.getByText('This folder is empty')).toBeVisible();
  await page.keyboard.press('Control+v');
  await expect(item('plan (copy).txt')).toBeVisible();
  const { nodes } = await api<{ nodes: Array<{ name: string }> }>(page, 'GET', `/api/fs?parentId=${folder.id}`);
  expect(nodes.map((n) => n.name)).toEqual(['plan (copy).txt']);

  // Back, select everything between two items, delete
  await page.keyboard.press('Backspace');
  await expect(item('plan (copy).txt')).toHaveCount(0);
  await item('plan (copy 2).txt').click();
  await item('plan.txt').click({ modifiers: ['Shift'] });
  await expect(explorer.getByText('2 selected')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(item('plan.txt')).toHaveCount(0);
  await expect(item('plan (copy 2).txt')).toHaveCount(0);
});

test('renaming with F2 keeps the extension selected apart, Escape cancels', async ({ page }) => {
  await openDesktop(page);
  await api(page, 'POST', '/api/fs', { name: 'draft.txt', type: 'FILE' });
  const explorer = await openExplorer(page);
  await explorer.getByText('draft.txt', { exact: true }).click();
  await page.keyboard.press('F2');
  await page.keyboard.type('final');
  await page.keyboard.press('Escape');
  await expect(explorer.getByText('draft.txt', { exact: true })).toBeVisible();
  await page.keyboard.press('F2');
  await page.keyboard.type('final'); // replaces the name, not the extension
  await page.keyboard.press('Enter');
  await expect(explorer.getByText('final.txt', { exact: true })).toBeVisible();
});

test('the list is sorted by the chosen column, and remembers it', async ({ page }) => {
  await openDesktop(page);
  for (const [name, content] of [['a.txt', 'x'.repeat(5000)], ['b.txt', 'x']]) await api(page, 'POST', '/api/fs', { name, type: 'FILE', content });
  let explorer = await openExplorer(page);
  await explorer.getByTitle('Show as a list').click();
  const names = () => explorer.locator('[data-node]').evaluateAll((els) => els.map((el) => /[ab]\.txt/.exec(el.textContent ?? '')?.[0]).filter(Boolean));
  expect(await names()).toEqual(['a.txt', 'b.txt']);
  await explorer.getByRole('button', { name: 'Size' }).click(); // largest first
  await explorer.getByRole('button', { name: /^Size/ }).click();
  expect(await names()).toEqual(['b.txt', 'a.txt']);

  await page.reload();
  explorer = page.getByRole('dialog', { name: 'File Explorer' });
  if (!(await explorer.isVisible())) explorer = await openExplorer(page);
  await expect(explorer.getByRole('button', { name: 'Size ↑' })).toBeVisible();
});

test('a folder downloads as a zip with everything in it', async ({ page }) => {
  await openDesktop(page);
  const folder = (await api<NodeBody>(page, 'POST', '/api/fs', { name: 'Trip', type: 'DIRECTORY' })).node;
  await api(page, 'POST', '/api/fs', { name: 'packing.txt', type: 'FILE', parentId: folder.id, content: 'socks' });
  const explorer = await openExplorer(page);
  await explorer.getByText('Trip', { exact: true }).click({ button: 'right' });
  const download = page.waitForEvent('download');
  await explorer.getByRole('button', { name: 'Download', exact: true }).last().click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Trip.zip');
  const zip = readFileSync((await file.path())!);
  expect(zip.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
  expect(zip.includes('Trip/packing.txt')).toBe(true);
});
