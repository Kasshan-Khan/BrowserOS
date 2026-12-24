/**
 * Where to go after signing in. The address comes from the page's own link, so
 * anyone can write it: only pages of this site are followed.
 */
export function safePath(wanted: string | null, origin: string, fallback = '/desktop'): string {
  if (!wanted) return fallback;
  try {
    const url = new URL(wanted, origin);
    return url.origin === origin ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}
