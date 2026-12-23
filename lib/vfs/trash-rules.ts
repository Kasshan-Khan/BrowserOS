// How long deleted files stay in the Trash (shared by server, UI and tests).

export const TRASH_DAYS = 30;

// Files deleted before the Trash existed could not be restored until now, so
// their 30 days start here instead of on the day they were deleted.
export const TRASH_SINCE = new Date('2026-12-23T00:00:00Z');

const DAY_MS = 24 * 60 * 60 * 1000;

/** When an item in the Trash is deleted for good. */
export function purgeDate(deletedAt: Date | null): Date {
  const start = Math.max(deletedAt?.getTime() ?? 0, TRASH_SINCE.getTime());
  return new Date(start + TRASH_DAYS * DAY_MS);
}

/** Items deleted before this moment are due; null while nothing can be due yet. */
export function purgeCutoff(now: Date): Date | null {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * DAY_MS);
  return cutoff >= TRASH_SINCE ? cutoff : null;
}

/** Whole days left, never below 0. */
export function daysLeft(purgeAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((purgeAt.getTime() - now.getTime()) / DAY_MS));
}
