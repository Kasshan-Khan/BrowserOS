import { NextRequest } from 'next/server';
import { clearSessionCookie, getSession } from '@/lib/auth/session';
import { deleteAccount } from '@/lib/auth/delete-account';
import { verifyPassword } from '@/lib/auth/password';
import { checkUserRateLimit } from '@/lib/auth/rate-limit';
import { updateCachedSessions } from '@/lib/auth/session-store';
import { deleteAccountSchema, profileSchema } from '@/lib/validations/auth';
import { prisma } from '@/lib/db';
import { audit } from '@/lib/audit';
import { ok, badRequest, tooManyRequests, unauthorized, handleApiError, getClientIp } from '@/lib/api';

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return unauthorized();

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        role: true,
        avatarUrl: true,
        isActive: true,
        createdAt: true,
        guestUntil: true,
      },
    });

    if (!user || !user.isActive) return unauthorized();

    return ok({ user });
  } catch (error) {
    return handleApiError(error);
  }
}

// PATCH /api/auth/me — Change the name others see
export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { displayName } = profileSchema.parse(await request.json());
    const user = await prisma.user.update({ where: { id: session.userId }, data: { displayName } });
    await updateCachedSessions(user);
    return ok({ displayName: user.displayName });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/auth/me — Delete the account and everything in it. Needs the
// password; guests have none.
export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  // Someone at an unlocked computer must not be able to guess the password here
  const rateLimit = await checkUserRateLimit(session.userId);
  if (!rateLimit.allowed) return tooManyRequests('Too many attempts. Please try again later.');

  try {
    const { password } = deleteAccountSchema.parse(await request.json().catch(() => ({})));
    const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { passwordHash: true, guestUntil: true } });
    if (!user) return unauthorized();
    if (!user.guestUntil && !(await verifyPassword(user.passwordHash, password))) return badRequest('Your password is not correct');

    await deleteAccount(session.userId, session.sessionId);
    await clearSessionCookie();
    // Without the user, who is gone; an own action would need a migration
    audit({ action: 'AUTH_LOGOUT', metadata: { accountDeleted: true, guest: !!user.guestUntil }, ipAddress: getClientIp(request) });
    return ok({ deleted: true });
  } catch (error) {
    return handleApiError(error);
  }
}
