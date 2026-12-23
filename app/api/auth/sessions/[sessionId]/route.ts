import { NextRequest } from 'next/server';
import { getSession, destroySessionById } from '@/lib/auth/session';
import { audit } from '@/lib/audit';
import { ok, badRequest, notFound, unauthorized, handleApiError, getClientIp } from '@/lib/api';

type Params = { params: Promise<{ sessionId: string }> };

// DELETE /api/auth/sessions/:sessionId — Sign out one other device
export async function DELETE(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { sessionId } = await params;
    if (sessionId === session.sessionId) return badRequest('Use Sign out for this device');
    if (!(await destroySessionById(session.userId, sessionId))) return notFound('That device is already signed out');

    await audit({
      userId: session.userId,
      action: 'AUTH_LOGOUT',
      resource: `session:${sessionId}`,
      metadata: { otherDevice: true },
      ipAddress: getClientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
    });

    return ok({ ended: 1 });
  } catch (error) {
    return handleApiError(error);
  }
}
