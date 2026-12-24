import { test, expect } from '@playwright/test';
import { LINK_INTERCEPT_SCRIPT } from '../../lib/browser-frame';
import { openDesktop } from './support';

test('the Browser searches for words, and follows links and searches on a page', async ({ page }) => {
  // No real websites: every page has the script the proxy adds, a link and a search
  await page.route('**/api/proxy?*', (route) => {
    const address = new URL(route.request().url()).searchParams.get('url')!;
    return route.fulfill({
      contentType: 'text/html',
      body: `<head><base href="${address}">${LINK_INTERCEPT_SCRIPT}</head><p>Page ${address}</p>
        <a href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Ffound">A result</a>
        <form action="/search" method="${address.includes('duckduckgo') ? 'post' : 'get'}"><input name="q" aria-label="Search this site"><button name="go" value="1">Go</button></form>`,
    });
  });
  await openDesktop(page);
  await page.getByText('Browser', { exact: true }).dblclick();
  const browser = page.getByRole('dialog', { name: 'Browser' });
  const address = browser.getByLabel('Search or enter web address');
  const view = browser.frameLocator('iframe');

  await address.fill('weather in delhi');
  await address.press('Enter');
  await expect(address).toHaveValue('https://html.duckduckgo.com/html/?q=weather%20in%20delhi');
  await view.getByLabel('Search this site').fill('rain');
  await view.getByRole('button', { name: 'Go' }).click();
  await expect(address).toHaveValue('https://html.duckduckgo.com/search?q=rain&go=1');
  await view.getByRole('link', { name: 'A result' }).click();
  await expect(address).toHaveValue('https://example.org/found');
  await expect(view.getByText('Page https://example.org/found')).toBeVisible();
  await view.getByLabel('Search this site').fill('red shoes');
  await view.getByRole('button', { name: 'Go' }).click();
  await expect(address).toHaveValue('https://example.org/search?q=red+shoes&go=1');

  await browser.getByRole('button', { name: 'Back' }).click();
  await expect(address).toHaveValue('https://example.org/found');
  await address.fill('example.com');
  await address.press('Enter');
  await expect(view.getByText('Page https://example.com')).toBeVisible();
});
