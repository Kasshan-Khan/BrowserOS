import { NextRequest } from 'next/server';
import { getSession, destroyOtherSessions } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { audit } from '@/lib/audit';
import { ok, unauthorized, handleApiError, getClientIp } from '@/lib/api';

// GET /api/auth/sessions — List all active sessions
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const sessions = await prisma.session.findMany({
      where: {
        userId: session.userId,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        lastSeenAt: true,
      },
      orderBy: { lastSeenAt: 'desc' },
    });

    return ok({ sessions, currentSessionId: session.sessionId });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/auth/sessions — Sign out all other devices; this one stays signed in
export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const ended = await destroyOtherSessions(session.userId, session.sessionId);

    await audit({
      userId: session.userId,
      action: 'AUTH_LOGOUT',
      metadata: { otherDevices: true, ended },
      ipAddress: getClientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
    });

    return ok({ ended });
  } catch (error) {
    return handleApiError(error);
  }
}
