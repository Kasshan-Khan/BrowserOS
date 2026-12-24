import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { isGuest } from '@/lib/auth/guest';
import { keepGuest } from '@/lib/auth/guests';
import { takenReason } from '@/lib/auth/availability';
import { checkRateLimit } from '@/lib/auth/rate-limit';
import { signupSchema } from '@/lib/validations/auth';
import { audit } from '@/lib/audit';
import { ok, badRequest, tooManyRequests, unauthorized, handleApiError, getClientIp } from '@/lib/api';

// POST /api/auth/guest/keep — Turn the guest desktop into a normal account
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const session = await getSession();
  if (!session) return unauthorized('Your guest desktop has ended');
  if (!(await checkRateLimit(ip)).allowed) return tooManyRequests('Too many attempts. Please try again later.');

  try {
    if (!isGuest(session)) return badRequest('This desktop already has an account');
    const input = signupSchema.parse(await request.json());
    const taken = await takenReason(input);
    if (taken) return badRequest(taken);
    if (!(await keepGuest(session.userId, input))) return unauthorized('Your guest desktop has ended');

    await audit({
      userId: session.userId,
      action: 'AUTH_SIGNUP',
      metadata: { fromGuest: true },
      ipAddress: ip,
      userAgent: request.headers.get('user-agent') ?? undefined,
    });
    return ok({ message: 'Account created' });
  } catch (error) {
    return handleApiError(error);
  }
}
