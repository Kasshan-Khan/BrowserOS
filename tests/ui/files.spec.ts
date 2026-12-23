import { test, expect } from '@playwright/test';
import { api, befriend, openDesktop, openExplorer } from './support';

test('deleted files can be undone, restored from the Trash, or deleted forever', async ({ page }) => {
  await openDesktop(page);
  const { node } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'report.txt', type: 'FILE', content: 'numbers' });
  const explorer = await openExplorer(page);
  const file = explorer.getByText('report.txt', { exact: true });
  const deleteFile = async () => {
    await file.click({ button: 'right' });
    await explorer.getByRole('button', { name: 'Delete', exact: true }).last().click();
    await expect(file).toHaveCount(0);
  };

  await deleteFile();
  await page.getByRole('alert').getByRole('button', { name: 'Undo' }).click();
  await expect(file).toBeVisible();

  await deleteFile();
  await explorer.getByRole('button', { name: 'Close' }).click();
  await page.getByText('Trash', { exact: true }).dblclick();
  const trash = page.getByRole('dialog', { name: 'Trash', exact: true });
  const item = trash.getByRole('listitem', { name: 'report.txt' });
  await expect(item).toContainText('From Home');
  await expect(item).toContainText('30 days left');
  await item.getByRole('button', { name: 'Restore' }).click();
  await expect(trash.getByText('The Trash is empty')).toBeVisible();
  expect((await api<{ node: { content: string } }>(page, 'GET', `/api/fs/${node.id}`)).node.content).toBe('numbers');

  // The open Trash updates by itself
  await page.request.delete(`/api/fs/${node.id}`, { headers: { Origin: new URL(page.url()).origin } });
  await item.getByRole('button', { name: 'Delete forever' }).click();
  const confirm = trash.getByRole('dialog', { name: /Delete "report\.txt" forever/ });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: 'Delete forever' }).click();
  await confirm.getByRole('button', { name: 'Delete forever' }).click();
  await expect(trash.getByText('The Trash is empty')).toBeVisible();
});

test('a file shared with a friend can be viewed, then edited, live', async ({ page, browser }) => {
  await openDesktop(page, 'Alice');
  const friend = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const bob = await openDesktop(friend, 'Bob');
  await befriend(page, friend, bob.username);
  await api(page, 'POST', '/api/fs', { name: 'ideas.txt', type: 'FILE', content: 'first idea' });

  // Alice shares it as view only
  const explorer = await openExplorer(page);
  await explorer.getByText('ideas.txt', { exact: true }).click({ button: 'right' });
  await explorer.getByRole('button', { name: 'Share…' }).click();
  const dialog = explorer.getByRole('dialog', { name: 'Share "ideas.txt"' });
  const access = dialog.getByLabel('Access for Bob');
  await expect(access).toHaveValue('');
  await access.selectOption('Can view');
  await expect(friend.getByRole('alert').filter({ hasText: 'Alice shared "ideas.txt" with you' })).toBeVisible();

  // Bob finds it, and cannot type in it
  const bobExplorer = await openExplorer(friend);
  await bobExplorer.getByText('Shared with me', { exact: true }).dblclick();
  await expect(bobExplorer.getByText('Alice · view only')).toBeVisible();
  await bobExplorer.getByText('ideas.txt', { exact: true }).dblclick();
  const bobEditor = friend.getByRole('dialog', { name: 'ideas.txt' });
  const bobText = bobEditor.getByRole('textbox');
  await expect(bobText).toHaveValue('first idea');
  await expect(bobText).toHaveAttribute('readonly', '');
  await expect(bobEditor.getByText('View only')).toBeVisible();

  // Alice lets him edit: his open editor unlocks, and his text reaches hers
  await access.selectOption('Can edit');
  await expect(bobText).not.toHaveAttribute('readonly', '');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await explorer.getByText('ideas.txt', { exact: true }).dblclick();
  const aliceText = page.getByRole('dialog', { name: 'ideas.txt' }).getByRole('textbox');
  await expect(aliceText).toHaveValue('first idea');
  await bobText.fill('second idea');
  await expect(aliceText).toHaveValue('second idea');

  // Alice deletes it: it is gone for Bob too
  await page.getByRole('dialog', { name: 'ideas.txt' }).getByRole('button', { name: 'Close' }).click();
  await explorer.getByText('ideas.txt', { exact: true }).click({ button: 'right' });
  await explorer.getByRole('button', { name: 'Delete', exact: true }).last().click();
  await expect(bobEditor.getByText('This file was deleted or is no longer shared with you')).toBeVisible();
  await expect(bobExplorer.getByText('Files that friends share with you appear here')).toBeVisible();
  await friend.context().close();
});

test('a folder shared as view only offers no changes', async ({ page, browser }) => {
  await openDesktop(page, 'Alice');
  const friend = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const bob = await openDesktop(friend, 'Bob');
  await befriend(page, friend, bob.username);
  const { node: folder } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'Photos', type: 'DIRECTORY' });
  await api(page, 'POST', '/api/fs', { name: 'list.txt', type: 'FILE', parentId: folder.id, content: 'a' });
  const { user } = await api<{ user: { id: string } }>(friend, 'GET', '/api/auth/me');
  await api(page, 'POST', `/api/fs/${folder.id}/permissions`, { userId: user.id, level: 'VIEWER' });

  const explorer = await openExplorer(friend);
  await explorer.getByText('Shared with me', { exact: true }).dblclick();
  await explorer.getByText('Photos', { exact: true }).dblclick();
  await expect(explorer.getByText('View only', { exact: true })).toBeVisible();
  await expect(explorer.getByTitle('New File')).toHaveCount(0);
  await explorer.getByText('list.txt', { exact: true }).click({ button: 'right' });
  await expect(explorer.getByRole('button', { name: 'Open' })).toBeVisible();
  for (const name of ['Share…', 'Rename', 'Delete']) await expect(explorer.getByRole('button', { name, exact: true })).toHaveCount(0);
  await friend.keyboard.press('Escape');

  // Dragged to his desktop it becomes his own copy
  await explorer.getByText('list.txt', { exact: true }).dragTo(friend.locator('body'), { targetPosition: { x: 40, y: 600 } });
  await expect(friend.getByRole('region', { name: 'Desktop files' }).getByTitle('list.txt')).toBeVisible();
  await expect(explorer.getByText('list.txt', { exact: true })).toBeVisible();

  // Bob takes it off his list
  await explorer.getByRole('button', { name: 'Shared with me' }).click();
  await explorer.getByText('Photos', { exact: true }).click({ button: 'right' });
  await explorer.getByRole('button', { name: 'Remove from list' }).last().click();
  await explorer.getByRole('dialog', { name: 'Remove "Photos"?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(explorer.getByText('Files that friends share with you appear here')).toBeVisible();
  await friend.context().close();
});
