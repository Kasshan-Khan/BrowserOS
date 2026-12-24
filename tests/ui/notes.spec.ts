import { test, expect } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

type Nodes = { nodes: Array<{ id: string; name: string; type: string }> };

test('notes are files: they stay when the window is closed right after typing', async ({ page }) => {
  await openDesktop(page);
  await page.getByText('Notes', { exact: true }).dblclick();
  let notes = page.getByRole('dialog', { name: 'Notes' });
  await notes.getByRole('button', { name: 'New note' }).first().click();
  await notes.getByRole('textbox', { name: 'Note', exact: true }).fill('Shopping\nmilk');
  await notes.getByRole('button', { name: 'Close' }).click(); // before it was saved
  await expect(notes).toHaveCount(0);

  await expect.poll(async () => {
    const home = (await api<Nodes>(page, 'GET', '/api/fs')).nodes.find((n) => n.name === 'home')!;
    const folder = (await api<Nodes>(page, 'GET', `/api/fs?parentId=${home.id}`)).nodes.find((n) => n.name === 'Notes')!;
    return (await api<Nodes>(page, 'GET', `/api/fs?parentId=${folder.id}`)).nodes.map((n) => n.name);
  }).toEqual(['Shopping.txt']);

  await page.getByText('Notes', { exact: true }).dblclick();
  notes = page.getByRole('dialog', { name: 'Notes' });
  await notes.getByRole('button', { name: /^Shopping/ }).click();
  const text = notes.getByRole('textbox', { name: 'Note', exact: true });
  await expect(text).toHaveValue('Shopping\nmilk');

  // A new first line renames it
  await text.fill('Groceries\nmilk');
  await expect(notes.getByRole('button', { name: /^Groceries/ })).toBeVisible();

  // Deleting can be undone
  await notes.getByRole('listitem').hover();
  await notes.getByRole('button', { name: 'Delete Groceries' }).click();
  await expect(notes.getByText('No notes yet')).toBeVisible();
  await page.getByRole('alert').getByRole('button', { name: 'Undo' }).click();
  await expect(notes.getByRole('button', { name: /^Groceries/ })).toBeVisible();
});

test('notes from before they were files are moved, once', async ({ page }) => {
  await openDesktop(page);
  await api(page, 'PUT', '/api/desktop/windows', {
    windows: [{
      instanceId: 'old-notes', appId: 'notes', title: 'Notes', x: 100, y: 80, width: 700, height: 500, isMinimized: false, isMaximized: false, zIndex: 101,
      appState: { notes: [{ id: '1', title: 'Ideas', content: 'Ideas\nfirst', updatedAt: '2026-01-01' }, { id: '2', title: 'Empty', content: '', updatedAt: '2026-01-01' }], selectedId: '1' },
    }],
  });
  await page.goto('/desktop');
  const notes = page.getByRole('dialog', { name: 'Notes' });
  await notes.getByRole('button', { name: /^Ideas/ }).click();
  await expect(notes.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('Ideas\nfirst');
  await expect.poll(async () => JSON.stringify((await api<{ windows: unknown[] }>(page, 'GET', '/api/desktop/windows')).windows)).not.toContain('first');
  await page.reload();
  await expect(notes.getByRole('button', { name: /^Ideas/ })).toBeVisible();
  await expect(notes.getByRole('listitem')).toHaveCount(1);
});
