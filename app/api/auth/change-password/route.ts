import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { getSession, destroyOtherSessions } from '@/lib/auth/session';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { checkUserRateLimit } from '@/lib/auth/rate-limit';
import { changePasswordSchema } from '@/lib/validations/auth';
import { audit } from '@/lib/audit';
import { ok, badRequest, tooManyRequests, unauthorized, handleApiError, getClientIp } from '@/lib/api';

// POST /api/auth/change-password — Change the password while signed in.
// Signs out every other device.
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  // Someone at an unlocked computer must not be able to guess the password here
  const rateLimit = await checkUserRateLimit(session.userId);
  if (!rateLimit.allowed) return tooManyRequests('Too many attempts. Please try again later.');

  try {
    const input = changePasswordSchema.parse(await request.json());

    const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { passwordHash: true } });
    if (!user || !(await verifyPassword(user.passwordHash, input.currentPassword))) {
      return badRequest('Your current password is not correct');
    }
    if (input.newPassword === input.currentPassword) {
      return badRequest('The new password must be different from the current one');
    }

    const passwordHash = await hashPassword(input.newPassword);
    await prisma.$transaction([
      prisma.user.update({ where: { id: session.userId }, data: { passwordHash } }),
      // Reset links that were emailed before stop working
      prisma.passwordResetToken.updateMany({
        where: { userId: session.userId, usedAt: null },
        data: { usedAt: new Date() },
      }),
    ]);
    const ended = await destroyOtherSessions(session.userId, session.sessionId);

    await audit({
      userId: session.userId,
      action: 'AUTH_PASSWORD_CHANGE',
      metadata: { otherDevicesSignedOut: ended },
      ipAddress: getClientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
    });

    return ok({ ended });
  } catch (error) {
    return handleApiError(error);
  }
}
