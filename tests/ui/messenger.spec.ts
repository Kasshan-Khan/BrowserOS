import { test, expect, type Page } from '@playwright/test';
import { befriend, openDesktop } from './support';

async function twoFriends(page: Page, friend: Page) {
  const alice = await openDesktop(page, 'Alice');
  const bob = await openDesktop(friend, 'Bob');
  await befriend(page, friend, bob.username);
  return { alice, bob };
}

const say = async (page: Page, to: string, content: string) => {
  const { friendships } = await (await page.request.get('/api/social/friends')).json();
  const friend = friendships.flatMap((f: any) => [f.user, f.friend]).find((u: any) => u.displayName === to);
  const res = await page.request.post('/api/social/messages', { data: { receiverId: friend.id, content }, headers: { Origin: new URL(page.url()).origin } });
  expect(res.ok(), await res.text()).toBeTruthy();
};

const bell = (page: Page) => page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: /^Notifications/ });

test('a message is announced, opens from the notification, and is read', async ({ page, browser }) => {
  const friend = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await twoFriends(page, friend);

  // Alice asked, so she hears that Bob accepted
  await expect(page.getByRole('alert').filter({ hasText: 'Bob is now your friend' })).toBeVisible();

  await say(friend, 'Alice', 'Lunch at one?');
  await say(friend, 'Alice', 'Or at two?');
  await expect(page.getByRole('alert').filter({ hasText: 'Bob: Lunch at one?' })).toBeVisible();
  await expect(page).toHaveTitle(/^\(2\) BrowserOS/);

  await bell(page).click();
  const centre = page.getByRole('dialog', { name: 'Notifications' });
  await centre.getByRole('button', { name: /2 new messages from Bob/ }).click();
  const messenger = page.getByRole('dialog', { name: 'Messenger' });
  await expect(messenger.getByRole('log').getByText('Or at two?')).toBeVisible();

  // Answers arrive live, once, and are not announced while the conversation is on screen
  await messenger.getByPlaceholder('Type a message...').fill('Two is good');
  await messenger.getByPlaceholder('Type a message...').press('Enter');
  await expect(messenger.getByRole('log').getByText('Two is good')).toHaveCount(1);
  await say(friend, 'Alice', 'See you then');
  await expect(messenger.getByRole('log').getByText('See you then')).toHaveCount(1);
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName('Notifications');
});

test('messages that came while away are waiting, and minimized chats still announce', async ({ page, browser }) => {
  const friend = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await twoFriends(page, friend);
  await page.goto('about:blank');
  for (let i = 1; i <= 55; i++) await say(friend, 'Alice', `message ${i}.`);

  await page.goto('/desktop');
  await expect(bell(page)).toHaveAccessibleName('Notifications, 1 new');
  await bell(page).click();
  await page.getByRole('dialog', { name: 'Notifications' }).getByRole('button', { name: /55 new messages from Bob/ }).click();

  const messenger = page.getByRole('dialog', { name: 'Messenger' });
  const log = messenger.getByRole('log');
  await expect(log.getByText('message 55.')).toBeInViewport();
  await expect(log.getByText('message 5.', { exact: true })).toHaveCount(0);
  await log.getByRole('button', { name: 'Show older messages' }).click();
  await expect(log.getByText('message 1.', { exact: true })).toHaveCount(1);
  await expect(log.getByText('message 55.')).toHaveCount(1);
  await expect(log.getByRole('button', { name: 'Show older messages' })).toHaveCount(0);

  await messenger.getByRole('button', { name: 'Minimize' }).click();
  await say(friend, 'Alice', 'Still there?');
  await expect(page.getByRole('alert').filter({ hasText: 'Bob: Still there?' })).toBeVisible();
  await page.getByRole('alert').filter({ hasText: 'Still there?' }).getByRole('button', { name: 'Open' }).click();
  await expect(messenger).toHaveCount(1);
  await expect(log.getByText('Still there?')).toBeInViewport();
  await expect(bell(page)).toHaveAccessibleName('Notifications');
});

test('a message that cannot be sent is not lost', async ({ page, browser }) => {
  const friend = await (await browser.newContext()).newPage();
  await twoFriends(page, friend);
  await page.getByText('Messenger', { exact: true }).dblclick();
  const messenger = page.getByRole('dialog', { name: 'Messenger' });
  await messenger.getByRole('button', { name: /Bob/ }).click();
  await page.route('**/api/social/messages', (route) => route.abort());
  const field = messenger.getByPlaceholder('Type a message...');
  await field.fill('important');
  await field.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'could not be sent' })).toBeVisible();
  await expect(field).toHaveValue('important');
});
