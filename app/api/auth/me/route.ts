import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { updateCachedSessions } from '@/lib/auth/session-store';
import { profileSchema } from '@/lib/validations/auth';
import { prisma } from '@/lib/db';
import { ok, unauthorized, handleApiError } from '@/lib/api';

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
