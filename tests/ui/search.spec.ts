import { test, expect, type Page } from '@playwright/test';
import { api, openDesktop } from './support';

async function openSearch(page: Page) {
  await page.keyboard.press('Control+Space');
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search.getByRole('combobox')).toBeFocused();
  return search;
}

test('the search finds apps, settings, files and what is in them', async ({ page }) => {
  await openDesktop(page);
  await api(page, 'POST', '/api/fs', { name: 'trip.txt', type: 'FILE', content: 'Pack the blue umbrella and the tickets' });
  await api(page, 'POST', '/api/fs', { name: 'umbrella.txt', type: 'FILE', content: 'a shop' });

  let search = await openSearch(page);
  await search.getByRole('combobox').fill('umbrella');
  const options = search.getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toContainText('umbrella.txt');
  await expect(options.nth(1)).toContainText('Pack the blue umbrella and the tickets');
  await expect(options.nth(1).locator('mark')).toHaveText('umbrella');
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(search).toHaveCount(0);
  const editor = page.getByRole('dialog', { name: 'trip.txt' });
  await expect(editor.getByRole('textbox', { name: 'Text' })).toHaveValue(/blue umbrella/);

  // A page of the settings, also when they are open already
  for (const [words, heading] of [['shortcuts', 'Keyboard shortcuts'], ['quota', 'Storage']]) {
    search = await openSearch(page);
    await search.getByRole('combobox').fill(words);
    await expect(search.getByRole('option').first()).toContainText(heading);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('heading', { name: heading })).toBeVisible();
  }
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(1);
});

test('the search works out sums, and closes without losing the place', async ({ page }) => {
  await openDesktop(page);
  let search = await openSearch(page);
  await search.getByRole('combobox').fill('15% of 80');
  await expect(search.getByRole('option').first()).toContainText('= 12');
  await search.getByRole('combobox').fill('nothing is called this');
  await expect(search.getByRole('status')).toHaveText('No results for “nothing is called this”');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);

  search = await openSearch(page);
  await search.getByRole('combobox').fill('text editor');
  await page.keyboard.press('Enter');
  const text = page.getByRole('dialog', { name: 'Text Editor' }).getByRole('textbox', { name: 'Text' });
  await text.fill('one');
  search = await openSearch(page);
  await page.keyboard.press('Control+Space');
  await expect(search).toHaveCount(0);
  await expect(text).toBeFocused();
});
