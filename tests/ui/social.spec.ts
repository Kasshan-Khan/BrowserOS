import { test, expect, type Page } from '@playwright/test';
import { api, befriend, desktopFolder, openDesktop } from './support';

async function twoFriends(page: Page, friend: Page) {
  await openDesktop(page, 'Alice');
  const bob = await openDesktop(friend, 'Bob');
  await befriend(page, friend, bob.username);
}
const second = async (browser: import('@playwright/test').Browser) => (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const messengerOf = async (page: Page) => {
  await page.getByText('Messenger', { exact: true }).dblclick();
  return page.getByRole('dialog', { name: 'Messenger' });
};

test('messages, groups and friends can be deleted', async ({ page, browser }) => {
  const friend = await second(browser);
  await twoFriends(page, friend);
  const [mine, theirs] = [await messengerOf(page), await messengerOf(friend)];
  await mine.getByRole('button', { name: /^B Bob/ }).click();
  await theirs.getByRole('button', { name: /^A Alice/ }).click();
  await expect(mine.getByText('Online')).toBeVisible(); // a new friend is known to be online

  const field = mine.getByPlaceholder('Type a message...');
  for (const text of ['Hello Bob', 'Oops, wrong chat']) { await field.fill(text); await field.press('Enter'); }
  await expect(theirs.getByRole('log').getByText('Oops, wrong chat')).toBeVisible();
  await expect(theirs.getByRole('button', { name: /^Delete message/ })).toHaveCount(0); // not theirs
  await mine.getByRole('button', { name: 'Delete message: Oops, wrong chat' }).click();
  await mine.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(theirs.getByRole('log').getByText('Oops, wrong chat')).toHaveCount(0);
  await expect(mine.getByRole('log').getByText('Oops, wrong chat')).toHaveCount(0);
  await expect(mine.getByRole('log').getByText('Hello Bob')).toBeVisible();

  await mine.getByRole('button', { name: 'New group' }).click();
  await mine.getByPlaceholder('Group name').fill('Trip');
  await mine.getByRole('checkbox', { name: 'Bob' }).check();
  await mine.getByRole('button', { name: /Create Group/ }).click();
  await theirs.getByRole('button', { name: /Trip/ }).click();
  await mine.getByRole('button', { name: 'Group members' }).click();
  await mine.getByRole('button', { name: 'Remove Bob' }).click();
  await expect(theirs.getByRole('button', { name: /Trip/ })).toHaveCount(0);
  await mine.getByRole('button', { name: 'Add Bob' }).click();
  await expect(theirs.getByRole('button', { name: /Trip/ })).toBeVisible();
  await mine.getByRole('button', { name: 'Delete group…' }).click();
  await mine.getByRole('button', { name: 'Delete group', exact: true }).click();
  await expect(mine.getByRole('button', { name: /Trip/ })).toHaveCount(0);
  await expect(theirs.getByRole('button', { name: /Trip/ })).toHaveCount(0);

  await theirs.getByRole('button', { name: /^A Alice/ }).click();
  await theirs.getByRole('button', { name: 'Remove friend' }).click();
  await theirs.getByRole('dialog').getByRole('button', { name: 'Remove friend' }).click();
  for (const side of [mine, theirs]) await expect(side.getByText('No friends yet', { exact: false })).toBeVisible();

  // Asking again, and taking it back
  await theirs.getByRole('button', { name: 'Add friend' }).click();
  const { data } = await (await page.request.get('/api/auth/me')).json();
  await theirs.getByPlaceholder('Username').fill(data.user?.username ?? data.username);
  await theirs.getByRole('button', { name: 'Send Request' }).click();
  await expect(mine.getByRole('button', { name: 'Accept Bob' })).toBeVisible();
  await theirs.getByRole('button', { name: 'Cancel the request to Alice' }).click();
  await expect(mine.getByRole('button', { name: 'Accept Bob' })).toHaveCount(0);
});

test('AirDrop sends a file from any folder, and says when one arrives', async ({ page, browser }) => {
  const friend = await second(browser);
  await twoFriends(page, friend);
  const desktop = await desktopFolder(page);
  await api(page, 'POST', '/api/fs', { name: 'plan.txt', type: 'FILE', content: 'one', parentId: desktop.id });

  await page.getByText('AirDrop', { exact: true }).dblclick();
  const mine = page.getByRole('dialog', { name: 'AirDrop' });
  await mine.getByRole('button', { name: 'Send to Bob' }).click();
  await mine.getByRole('combobox', { name: 'File' }).selectOption({ label: 'home/Desktop/plan.txt (3 B)' });
  await mine.getByRole('button', { name: 'Send file' }).click();

  await friend.getByRole('alert').filter({ hasText: 'Alice wants to send you "plan.txt"' }).getByRole('button', { name: 'Open' }).click();
  await friend.getByRole('dialog', { name: 'AirDrop' }).getByRole('button', { name: 'Accept plan.txt' }).click();
  await expect(friend.getByRole('alert').filter({ hasText: '"plan.txt" is in your home folder' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: '"plan.txt" was accepted' })).toBeVisible();
  await expect(friend.getByRole('dialog', { name: 'AirDrop' }).getByText('No files waiting')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('Messenger shows the chats, then one of them', async ({ page, browser }) => {
    await twoFriends(page, await second(browser));
    await page.getByRole('region', { name: 'Home screen' }).getByRole('button', { name: /Messenger/ }).tap();
    const messenger = page.getByRole('dialog', { name: 'Messenger' });
    await messenger.getByRole('button', { name: /^B Bob/ }).tap();
    for (const name of ['Send', 'Video call', 'Remove friend']) {
      const box = (await messenger.getByRole('button', { name }).boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(375);
    }
    await messenger.getByPlaceholder('Type a message...').fill('From my phone');
    await messenger.getByRole('button', { name: 'Send' }).tap();
    await expect(messenger.getByRole('log').getByText('From my phone')).toBeVisible();
    await messenger.getByRole('button', { name: 'Back to all chats' }).tap();
    await expect(messenger.getByRole('button', { name: /^B Bob/ })).toBeVisible();
  });
});
