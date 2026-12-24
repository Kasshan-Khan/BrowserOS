import { redis } from '@/lib/redis';
import { deleteExpiredGuests } from '@/lib/auth/guests';
import { purgeExpired } from '@/lib/vfs/trash';

// Deletes what is due: old things in everyone's Trash, and guest desktops whose
// time is over. Started by server.ts, because the app has no separate
// scheduler: the server runs it soon after it starts and then every few hours.
// The Redis lock keeps restarts and other server instances from repeating it.

const FIRST_RUN_MS = 60_000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const LOCK_KEY = 'trash:cleanup';

export async function runCleanup(): Promise<void> {
  try {
    const locked = await redis.set(LOCK_KEY, '1', 'EX', INTERVAL_MS / 1000 - 300, 'NX');
    if (locked !== 'OK') return;
    try {
      const guests = await deleteExpiredGuests();
      if (guests > 0) console.log(`[Guests] Deleted ${guests} expired guest desktops`);
      const purged = await purgeExpired();
      if (purged > 0) console.log(`[Trash] Deleted ${purged} expired items for good`);
    } catch (err) {
      await redis.del(LOCK_KEY).catch(() => {}); // let the next run try again
      throw err;
    }
  } catch (err) {
    console.error('[Cleanup] Failed:', err instanceof Error ? err.message : err);
  }
}

export function scheduleCleanup(): void {
  setTimeout(() => void runCleanup(), FIRST_RUN_MS).unref();
  setInterval(() => void runCleanup(), INTERVAL_MS).unref();
}
