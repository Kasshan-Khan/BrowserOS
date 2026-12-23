import { redis } from '@/lib/redis';
import { purgeExpired } from '@/lib/vfs/trash';

// Empties what is due from everyone's Trash. Started by server.ts, because
// the app has no separate scheduler: the server runs it soon after it starts
// and then every few hours. The Redis lock keeps restarts and other server
// instances from repeating it.

const FIRST_RUN_MS = 60_000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;
const LOCK_KEY = 'trash:cleanup';

export async function runTrashCleanup(): Promise<void> {
  try {
    const locked = await redis.set(LOCK_KEY, '1', 'EX', INTERVAL_MS / 1000 - 300, 'NX');
    if (locked !== 'OK') return;
    try {
      const purged = await purgeExpired();
      if (purged > 0) console.log(`[Trash] Deleted ${purged} expired items for good`);
    } catch (err) {
      await redis.del(LOCK_KEY).catch(() => {}); // let the next run try again
      throw err;
    }
  } catch (err) {
    console.error('[Trash] Cleanup failed:', err instanceof Error ? err.message : err);
  }
}

export function scheduleTrashCleanup(): void {
  setTimeout(() => void runTrashCleanup(), FIRST_RUN_MS).unref();
  setInterval(() => void runTrashCleanup(), INTERVAL_MS).unref();
}
