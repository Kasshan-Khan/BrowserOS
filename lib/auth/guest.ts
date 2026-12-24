// Guest rules shared by the server and the browser.

export const GUEST_HOURS = 24;

type MaybeGuest = { guestUntil?: string | null } | null | undefined;

export const isGuest = (user: MaybeGuest): boolean => Boolean(user?.guestUntil);

/** Why a guest cannot do this, or null. `what` completes "… need an account". */
export function guestRefusal(user: MaybeGuest, what: string): string | null {
  return isGuest(user) ? `${what} need an account. Choose "Keep my desktop" in the taskbar to create one; your files stay.` : null;
}

/** "23 h", or minutes in the last hour. */
export function timeLeft(until: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.ceil((new Date(until).getTime() - now) / 60_000));
  return minutes > 60 ? `${Math.floor(minutes / 60)} h` : `${minutes} min`;
}
