// When the earlier content of a file is kept (shared by server, UI and tests).
//
// Editors save every second or two while someone types. Keeping each of those
// would fill the history with noise, so the content is kept when an editing
// session ends: after a pause, when someone else takes over, or every few
// minutes during long sessions.

const MINUTE = 60_000;

/** A pause this long ends an editing session. */
export const VERSION_PAUSE_MS = 5 * MINUTE;
/** During one long session, a version is kept this often. */
export const VERSION_EVERY_MS = 10 * MINUTE;
export const MAX_VERSIONS = 30; // per file
/** Larger files have no history. */
export const MAX_VERSION_BYTES = 2 * 1024 * 1024;
/** All versions of one user's files together; the oldest go first. */
export const MAX_HISTORY_BYTES = 25 * 1024 * 1024;

export interface SavedContent {
  size: number;
  savedAt: Date;
  savedBy: string | null;
  createdAt: Date;
}

/** Whether to keep the current content before it is replaced. */
export function shouldKeepVersion(current: SavedContent, lastKeptAt: Date | null, editorId: string | null, now: Date): boolean {
  if (current.size === 0 || current.size > MAX_VERSION_BYTES) return false;
  if (current.savedBy !== editorId) return true;
  if (now.getTime() - current.savedAt.getTime() >= VERSION_PAUSE_MS) return true;
  return now.getTime() - (lastKeptAt ?? current.createdAt).getTime() >= VERSION_EVERY_MS;
}
