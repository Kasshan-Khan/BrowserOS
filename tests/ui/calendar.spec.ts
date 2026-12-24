import { test, expect, type Page } from '@playwright/test';
import { api, desktopFolder, openDesktop } from './support';

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '');
const file = (title: string, start: Date, extra = '') => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${title}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 3_600_000))}`, `SUMMARY:${title}`, ...(extra ? [extra] : []), 'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n');

async function openCalendar(page: Page) {
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Open the calendar' }).click();
  const calendar = page.getByRole('dialog', { name: 'Calendar', exact: true });
  await expect(calendar.getByRole('button', { name: 'New event' })).toBeVisible();
  return calendar;
}

const savedCalendar = async (page: Page) => {
  const root = await api<{ nodes: any[] }>(page, 'GET', '/api/fs');
  const home = root.nodes.find((n) => n.name === 'home');
  const { nodes } = await api<{ nodes: any[] }>(page, 'GET', `/api/fs?parentId=${home.id}`);
  const found = nodes.find((n) => n.name === 'Calendar.ics');
  return found ? (await api<{ node: any }>(page, 'GET', `/api/fs/${found.id}`)).node.content as string : '';
};

test('events are added, repeated, left out once, and kept in a calendar file', async ({ page }) => {
  await openDesktop(page);
  const calendar = await openCalendar(page);
  await calendar.getByRole('button', { name: 'New event' }).click();
  const form = calendar.getByRole('dialog', { name: 'New event' });
  await expect(form.getByLabel('Name')).toBeFocused();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText('Give the event a name');
  await form.getByLabel('Name').fill('Yoga');
  await form.getByLabel('Repeats').selectOption('Every day');
  await form.getByRole('button', { name: 'Save' }).click();
  const day = calendar.getByRole('region', { name: 'Selected day' });
  await expect(day.getByRole('button', { name: /Yoga/ })).toBeVisible();
  await expect.poll(() => savedCalendar(page)).toMatch(/SUMMARY:Yoga[\s\S]*FREQ=DAILY/);

  // Still there after a reload; the first one is left out, the others stay
  await page.reload();
  const again = await openCalendar(page);
  await again.getByRole('region', { name: 'Selected day' }).getByRole('button', { name: /Yoga/ }).click();
  const edit = again.getByRole('dialog', { name: 'Edit event' });
  await edit.getByRole('button', { name: 'Delete' }).click();
  await edit.getByRole('button', { name: 'Only this one' }).click();
  await expect(again.getByRole('region', { name: 'Selected day' }).getByText('Nothing planned')).toBeVisible();
  await expect(again.getByRole('region', { name: 'Next events' }).getByRole('button', { name: /Yoga/ })).toHaveCount(5);
  await expect.poll(() => savedCalendar(page)).toContain('EXDATE');
});

test('a calendar file opens in the calendar, which takes over its events', async ({ page }) => {
  await openDesktop(page);
  const desktop = await desktopFolder(page);
  await api(page, 'POST', '/api/fs', { name: 'trip.ics', type: 'FILE', parentId: desktop.id, content: file('Flight', new Date(Date.now() + 86_400_000), 'X-GATE:B7'), mimeType: 'text/calendar' });
  await page.getByText('trip.ics', { exact: true }).dblclick();
  const calendar = page.getByRole('dialog', { name: 'Calendar', exact: true });
  await calendar.getByRole('dialog', { name: 'Add this event to your calendar?' }).getByRole('button', { name: 'Add' }).click();
  await expect(calendar.getByRole('region', { name: 'Next events' }).getByRole('button', { name: /Flight Tomorrow at/ })).toBeVisible();
  await expect.poll(() => savedCalendar(page)).toContain('X-GATE:B7');
});

test('reminders show on the desktop, once', async ({ page }) => {
  await openDesktop(page);
  const { nodes } = await api<{ nodes: any[] }>(page, 'GET', '/api/fs');
  const alarm = 'BEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM';
  await api(page, 'POST', '/api/fs', { name: 'Calendar.ics', type: 'FILE', parentId: nodes.find((n) => n.name === 'home').id, content: file('Dentist', new Date(Date.now() + 600_000), alarm), mimeType: 'text/calendar' });
  await page.reload();
  const reminder = page.getByRole('alert').filter({ hasText: 'Dentist ·' });
  await expect(reminder).toBeVisible();
  await reminder.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('dialog', { name: 'Calendar', exact: true })).toBeVisible();
  await page.reload();
  await page.waitForTimeout(4500);
  await expect(reminder).toHaveCount(0);
});
