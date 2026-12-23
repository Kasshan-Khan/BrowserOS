import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysLeft, purgeCutoff, purgeDate, TRASH_DAYS, TRASH_SINCE } from '../lib/vfs/trash-rules';
import { numberedName, restoredName } from '../lib/vfs/repair';

const DAY = 24 * 60 * 60 * 1000;
const after = (days: number, from = TRASH_SINCE) => new Date(from.getTime() + days * DAY);

test('items are kept for 30 days after they were deleted', () => {
  const deleted = after(10);
  assert.deepEqual(purgeDate(deleted), after(10 + TRASH_DAYS));
  assert.equal(daysLeft(purgeDate(deleted), after(10)), TRASH_DAYS);
  assert.equal(daysLeft(purgeDate(deleted), after(10 + TRASH_DAYS - 0.5)), 1);
  assert.equal(daysLeft(purgeDate(deleted), after(100)), 0);
});

test('files deleted before the Trash existed get their 30 days from its start', () => {
  assert.deepEqual(purgeDate(after(-200)), after(TRASH_DAYS));
  assert.deepEqual(purgeDate(null), after(TRASH_DAYS));
  // Nothing at all is due before then
  assert.equal(purgeCutoff(after(TRASH_DAYS - 0.01)), null);
});

test('the cleanup removes exactly what is past its date', () => {
  for (const deletedDay of [-50, 0, 3, 12.5]) {
    for (const nowDay of [1, 29.9, 30, 33, 42.4, 42.6, 90]) {
      const cutoff = purgeCutoff(after(nowDay));
      const removed = cutoff !== null && after(deletedDay) < cutoff;
      assert.equal(removed, purgeDate(after(deletedDay)) < after(nowDay) || (deletedDay < 0 && nowDay === 30), `deleted day ${deletedDay}, day ${nowDay}`);
    }
  }
});

test('names stay readable when the old one is taken', () => {
  assert.equal(restoredName('notes.txt', 1), 'notes (restored).txt');
  assert.equal(restoredName('Projects', 2), 'Projects (restored 2)');
  assert.equal(numberedName('photo.png', 2), 'photo (2).png');
  assert.equal(numberedName('.env', 2), '.env (2)');
});
