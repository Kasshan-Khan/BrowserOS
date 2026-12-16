import { test, expect } from '@playwright/test';
import { api, desktopFolder, openDesktop } from './support';

test('apps open from the desktop and windows minimize, restore and close', async ({ page }) => {
  await openDesktop(page);
  const taskbar = page.getByRole('toolbar', { name: 'Taskbar' });

  await page.getByText('Calculator', { exact: true }).dblclick();
  const calc = page.getByRole('dialog', { name: 'Calculator' });
  await expect(calc).toBeVisible();
  for (const key of ['7', '×', '6', '=']) await calc.getByRole('button', { name: key, exact: true }).click();
  await expect(calc.getByText('42', { exact: true })).toBeVisible();

  await calc.getByRole('button', { name: 'Minimize' }).click();
  await expect(calc).toBeHidden();
  await taskbar.getByRole('button', { name: 'Calculator' }).click();
  await expect(calc).toBeVisible();

  await calc.getByRole('button', { name: 'Close' }).click();
  await expect(calc).toHaveCount(0);
});

test('a taskbar app opens once and toggles when clicked again', async ({ page }) => {
  await openDesktop(page);
  const taskbar = page.getByRole('toolbar', { name: 'Taskbar' });
  const terminal = page.getByRole('dialog', { name: 'Terminal' });

  await taskbar.getByRole('button', { name: 'Terminal' }).click();
  await expect(terminal).toBeVisible();
  await taskbar.getByRole('button', { name: 'Terminal' }).click();
  await expect(terminal).toBeHidden();
  await taskbar.getByRole('button', { name: 'Terminal' }).click();
  await expect(terminal).toBeVisible();
  await expect(terminal).toHaveCount(1);
});

test('file explorer creates, renames and opens folders, and they persist', async ({ page }) => {
  await openDesktop(page);
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'File Explorer' }).click();
  const explorer = page.getByRole('dialog', { name: 'File Explorer' });
  await expect(explorer).toBeVisible();

  await explorer.getByTitle('New Folder').click();
  const rename = explorer.getByRole('textbox');
  await expect(rename).toHaveValue('New Folder');
  await rename.fill('Projects');
  await rename.press('Enter');
  await expect(explorer.getByText('Projects', { exact: true })).toBeVisible();

  await explorer.getByText('Projects', { exact: true }).dblclick();
  await expect(explorer.getByText('This folder is empty')).toBeVisible();
  await explorer.getByTitle('New File').click();
  await explorer.getByRole('textbox').press('Enter');
  await expect(explorer.getByText('New File.txt', { exact: true })).toBeVisible();

  // Still there after a reload
  await page.reload();
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'File Explorer' }).click();
  await expect(page.getByRole('dialog', { name: 'File Explorer' }).getByText('Projects', { exact: true })).toBeVisible();
});

test('files on the desktop open, and drag into folders', async ({ page }) => {
  await openDesktop(page);
  const desktop = await desktopFolder(page);
  await api(page, 'POST', '/api/fs', { name: 'todo.txt', type: 'FILE', parentId: desktop.id, content: 'buy milk' });
  const folder = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'Archive', type: 'DIRECTORY', parentId: desktop.id });

  const files = page.getByRole('region', { name: 'Desktop files' });
  await expect(files.getByTitle('todo.txt')).toBeVisible(); // appears without a reload
  await files.getByTitle('todo.txt').dblclick();
  const editor = page.getByRole('dialog', { name: /todo\.txt/ });
  await expect(editor).toBeVisible();
  await expect(editor.getByText('buy milk')).toBeVisible();
  await editor.getByRole('button', { name: 'Close' }).click();

  await files.getByTitle('todo.txt').dragTo(files.getByTitle('Archive'));
  await expect(files.getByTitle('todo.txt')).toHaveCount(0);
  const inArchive = await api<{ nodes: { name: string }[] }>(page, 'GET', `/api/fs?parentId=${folder.node.id}`);
  expect(inArchive.nodes.map((n) => n.name)).toEqual(['todo.txt']);

  // Opening the folder shows the file in File Explorer, with the path in the breadcrumbs
  await files.getByTitle('Archive').dblclick();
  const explorer = page.getByRole('dialog', { name: /Archive|File Explorer/ });
  await expect(explorer.getByText('todo.txt', { exact: true })).toBeVisible();
  await expect(explorer.getByText('Desktop', { exact: true })).toBeVisible();
});

test('files drag from file explorer onto the desktop', async ({ page }) => {
  await openDesktop(page);
  const desktop = await desktopFolder(page);
  const root = await api<{ nodes: any[] }>(page, 'GET', '/api/fs');
  const home = root.nodes.find((n) => n.name === 'home');
  await api(page, 'POST', '/api/fs', { name: 'notes.md', type: 'FILE', parentId: home.id, content: '# hi' });

  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'File Explorer' }).click();
  const explorer = page.getByRole('dialog', { name: 'File Explorer' });
  await explorer.getByText('home', { exact: true }).dblclick();
  const item = explorer.getByText('notes.md', { exact: true });
  await expect(item).toBeVisible();

  // Drop on an empty spot of the desktop, left of the window
  await item.dragTo(page.locator('body'), { targetPosition: { x: 40, y: 600 } });
  await expect(page.getByRole('region', { name: 'Desktop files' }).getByTitle('notes.md')).toBeVisible();
  await expect(explorer.getByText('notes.md', { exact: true })).toHaveCount(0);
  const onDesktop = await api<{ nodes: { name: string }[] }>(page, 'GET', `/api/fs?parentId=${desktop.id}`);
  expect(onDesktop.nodes.map((n) => n.name)).toContain('notes.md');
});
