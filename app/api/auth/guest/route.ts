import { NextRequest } from 'next/server';
import { createSession, getSession, setSessionCookie } from '@/lib/auth/session';
import { createGuest, GuestLimitError } from '@/lib/auth/guests';
import { audit } from '@/lib/audit';
import { ok, badRequest, tooManyRequests, handleApiError, getClientIp } from '@/lib/api';

// POST /api/auth/guest — Start a guest desktop and sign in to it
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent') ?? undefined;

  try {
    if (await getSession()) return badRequest('You are already signed in');

    const user = await createGuest(ip);
    await setSessionCookie(await createSession(user, { ip, userAgent }));
    await audit({ userId: user.id, action: 'AUTH_SIGNUP', metadata: { guest: true }, ipAddress: ip, userAgent });

    const { id, email, username, displayName, role, avatarUrl, guestUntil } = user;
    return ok({ user: { id, email, username, displayName, role, avatarUrl, guestUntil } }, 201);
  } catch (error) {
    if (error instanceof GuestLimitError) return tooManyRequests(error.message);
    return handleApiError(error);
  }
}
