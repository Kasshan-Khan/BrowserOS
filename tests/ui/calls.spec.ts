import { test, expect, type Page } from '@playwright/test';
import { befriend, openDesktop } from './support';

// A camera and a microphone that only exist for the test
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

const callWindow = (page: Page) => page.getByRole('dialog', { name: 'Video Call' });

test('a call can be declined, made again, heard, and ends when its window is closed', async ({ page, browser }) => {
  const friend = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await openDesktop(page, 'Asha');
  const ben = await openDesktop(friend, 'Ben');
  await befriend(page, friend, ben.username);

  await page.getByText('Messenger', { exact: true }).dblclick();
  const messenger = page.getByRole('dialog', { name: 'Messenger' });
  await messenger.getByRole('button', { name: /^B Ben/ }).click();

  await messenger.getByRole('button', { name: 'Voice call' }).click();
  await callWindow(friend).getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The call was declined' })).toBeVisible();
  await expect(callWindow(page).getByText('No active call')).toBeVisible();

  await callWindow(page).getByRole('button', { name: 'Close' }).click();
  await messenger.getByRole('button', { name: 'Voice call' }).click();
  await expect(callWindow(page).getByText('Calling Ben…')).toBeVisible();
  await callWindow(friend).getByRole('button', { name: 'Accept' }).click();
  for (const side of [page, friend]) {
    await expect(callWindow(side).getByText('Connected')).toBeVisible();
    // The other person's sound is played
    await expect.poll(() => callWindow(side).locator('audio').evaluate((el: HTMLAudioElement) => (el.srcObject as MediaStream | null)?.getAudioTracks().length ?? 0)).toBe(1);
  }
  await callWindow(page).getByRole('button', { name: 'Mute' }).click();
  await expect(callWindow(page).getByRole('button', { name: 'Turn the microphone on' })).toBeVisible();

  await callWindow(page).getByRole('button', { name: 'Close' }).click();
  await expect(callWindow(friend).getByText('No active call')).toBeVisible();

  // The next one starts with the microphone on, and stops ringing when the caller gives up
  await messenger.getByRole('button', { name: 'Voice call' }).click();
  await expect(callWindow(friend).getByText('Incoming audio call')).toBeVisible();
  await callWindow(page).getByRole('button', { name: 'Hang up' }).click();
  await expect(callWindow(friend).getByText('No active call')).toBeVisible();
});
