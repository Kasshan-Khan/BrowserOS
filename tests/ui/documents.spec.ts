import { test, expect, type Locator, type Page } from '@playwright/test';
import { api, befriend, openDesktop, openExplorer } from './support';

const DOC_MIME = 'application/x-browseros-document';

async function newDocument(page: Page) {
  await page.getByText('Documents', { exact: true }).first().dblclick();
  await page.getByRole('dialog', { name: 'Documents' }).getByRole('button', { name: 'New document' }).click();
  const win = page.getByRole('dialog', { name: 'Untitled document' });
  await expect(win.getByRole('textbox', { name: 'Document text' })).toBeVisible();
  return win;
}

/** Clicks into the text, then moves the cursor. ProseMirror undoes jumps to the start in the first 200 ms after it gets focus. */
async function moveCursor(page: Page, text: Locator, key: string) {
  await text.click();
  await page.waitForTimeout(250);
  await page.keyboard.press(key);
}

test('documents are formatted, renamed and saved', async ({ page }) => {
  await openDesktop(page);
  const win = await newDocument(page);
  const text = win.getByRole('textbox', { name: 'Document text' });

  await win.getByLabel('Text style').selectOption('Title');
  await page.keyboard.type('Trip plan');
  await page.keyboard.press('Enter');
  await win.getByRole('button', { name: 'Checklist' }).click();
  await page.keyboard.type('Book train');
  await page.keyboard.press('Enter');
  await win.getByRole('button', { name: 'Bold' }).click();
  await page.keyboard.type('Pack');
  await expect(text.getByRole('heading', { name: 'Trip plan' })).toBeVisible();
  await expect(text.locator('strong')).toHaveText('Pack');
  await expect(text.getByRole('checkbox')).toHaveCount(2);

  await win.getByLabel('Document name').fill('Italy');
  await win.getByLabel('Document name').press('Enter');
  await expect(page.getByRole('dialog', { name: 'Italy' })).toBeVisible();
  await expect(win.or(page.getByRole('dialog', { name: 'Italy' })).getByText('Saved', { exact: true })).toBeVisible();

  // Still there after a reload, in the file system too
  await expect(async () => {
    const found = await api<{ nodes: any[] }>(page, 'GET', '/api/fs?q=Italy');
    expect(found.nodes[0]).toMatchObject({ name: 'Italy.bdoc', mimeType: DOC_MIME });
    const file = await api<{ node: { content: string } }>(page, 'GET', `/api/fs/${found.nodes[0].id}`);
    expect(JSON.parse(file.node.content).text).toBe('Trip plan\n[ ] Book train\n[ ] Pack');
  }).toPass({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Italy' }).getByRole('heading', { name: 'Trip plan' })).toBeVisible();
});

test('two people write one document, comment on it, and see each other', async ({ page, browser }) => {
  await openDesktop(page, 'Alice');
  const friend = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const bob = await openDesktop(friend, 'Bob');
  await befriend(page, friend, bob.username);

  const win = await newDocument(page);
  const text = win.getByRole('textbox', { name: 'Document text' });
  await text.click();
  await page.keyboard.type('Hello from Alice.');
  await win.getByRole('button', { name: 'Share' }).click();
  const share = win.getByRole('dialog', { name: /Share/ });
  await share.getByLabel('Access for Bob').selectOption('Can view');
  await page.keyboard.press('Escape');

  // Bob can read and comment, not write
  const explorer = await openExplorer(friend);
  await explorer.getByText('Shared with me', { exact: true }).dblclick();
  await explorer.getByText('Untitled document.bdoc', { exact: true }).dblclick();
  const bobWin = friend.getByRole('dialog', { name: 'Untitled document' });
  const bobText = bobWin.getByRole('textbox', { name: 'Document text' });
  await expect(bobText).toHaveText('Hello from Alice.');
  await expect(bobWin.getByText('View only')).toBeVisible();
  await expect(bobText).toHaveAttribute('contenteditable', 'false');
  await expect(win.getByRole('group', { name: 'Also here: Bob' })).toBeVisible();

  // Then Alice lets Bob write; Bob's open window changes by itself
  await win.getByRole('button', { name: 'Share' }).click();
  await share.getByLabel('Access for Bob').selectOption('Can edit');
  await page.keyboard.press('Escape');
  await expect(bobText).toHaveAttribute('contenteditable', 'true');

  // Both type at the same time, at different places
  await moveCursor(friend, bobText, 'Control+End');
  await moveCursor(page, text, 'Control+Home');
  await Promise.all([friend.keyboard.type(' And Bob.', { delay: 20 }), page.keyboard.type('Hi! ', { delay: 40 })]);
  for (const t of [text, bobText]) await expect(t).toContainText('Hi! Hello from Alice.');
  for (const t of [text, bobText]) await expect(t).toContainText('And Bob.');
  await expect(text.locator('.doc-caret[data-name="Bob"]')).toBeVisible();

  // A comment on selected text reaches the other side, moves with the text and can be resolved
  await friend.keyboard.press('Control+End');
  for (let i = 0; i < 8; i++) await friend.keyboard.press('Shift+ArrowLeft');
  await bobWin.getByRole('button', { name: 'Add comment' }).click();
  await bobWin.getByPlaceholder('Comment on this text').fill('Is this right?');
  await friend.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Bob commented on "Untitled document"' })).toBeVisible();
  await expect(text.locator('.doc-comment')).toHaveText('And Bob.');
  await moveCursor(page, text, 'Control+Home');
  await page.keyboard.type('First. ');
  await expect(bobText).toContainText('First. Hi!');
  await expect(bobText.locator('.doc-comment')).toHaveText('And Bob.');

  await win.getByRole('button', { name: 'Comments (1)' }).click();
  const thread = win.getByRole('article');
  await expect(thread).toContainText('Is this right?');
  await thread.click();
  await thread.getByPlaceholder('Reply').fill('Yes');
  await thread.getByRole('button', { name: 'Reply' }).click();
  await expect(bobWin.getByRole('article')).toContainText('Yes');
  await thread.getByRole('button', { name: 'Resolve' }).click();
  await expect(bobText.locator('.doc-comment')).toHaveCount(0);
  await friend.context().close();
});

test('an earlier version of a file can be looked at and restored', async ({ page }) => {
  await openDesktop(page);
  const { node } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'story.txt', type: 'FILE', content: 'the good version' });
  const explorer = await openExplorer(page);
  await explorer.getByText('story.txt', { exact: true }).dblclick();
  const editor = page.getByRole('dialog', { name: 'story.txt' });
  await editor.getByRole('button', { name: 'Version history' }).click();
  const history = editor.getByRole('dialog', { name: 'Version history of "story.txt"' });
  await expect(history.getByText('No earlier versions yet', { exact: false })).toBeVisible();
  await history.getByRole('button', { name: 'Close' }).click();

  // Make the file look a while old, so the next save keeps what it had
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  await prisma.fsNode.update({ where: { id: node.id }, data: { contentAt: new Date(Date.now() - 3_600_000) } });
  await prisma.$disconnect();
  await editor.getByPlaceholder('Start typing…').fill('a bad idea');
  await expect(editor.getByText('Saved', { exact: true })).toBeVisible();

  await editor.getByRole('button', { name: 'Version history' }).click();
  await history.getByRole('group', { name: 'Versions' }).getByRole('button').nth(1).click();
  await expect(history.getByRole('region', { name: 'Content of this version' })).toHaveText('the good version');
  await history.getByRole('button', { name: 'Restore this version' }).click();
  await expect(editor.getByPlaceholder('Start typing…')).toHaveValue('the good version');
});
