// Edge-runtime safe: no Node.js imports. Used by middleware.ts.

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isUnsafeMethod(method: string): boolean {
  return UNSAFE_METHODS.has(method.toUpperCase());
}

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * CSRF defense: a state-changing request must come from this app's own origin.
 *
 * - If the browser sent an Origin header, its host must match the host the
 *   request was addressed to (Host / X-Forwarded-Host) or the configured
 *   public app URL.
 * - Otherwise, if Sec-Fetch-Site is present it must be same-origin (or none,
 *   for user-initiated navigations).
 * - Requests with neither header come from non-browser clients, which cannot
 *   carry a victim's cookies, so they are allowed.
 */
export function isSameOriginRequest(
  headers: Headers,
  requestUrl: string,
  appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL
): boolean {
  const origin = headers.get('origin');

  if (origin) {
    const originHost = hostOf(origin);
    if (!originHost) return false; // includes the literal "null" origin

    const allowed = new Set<string>();
    const host = headers.get('host');
    if (host) allowed.add(host.toLowerCase());
    const forwardedHost = headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    if (forwardedHost) allowed.add(forwardedHost.toLowerCase());
    const requestHost = hostOf(requestUrl);
    if (requestHost) allowed.add(requestHost);
    const appHost = hostOf(appUrl);
    if (appHost) allowed.add(appHost);

    return allowed.has(originHost);
  }

  const fetchSite = headers.get('sec-fetch-site');
  if (fetchSite) return fetchSite === 'same-origin' || fetchSite === 'none';

  return true;
}
