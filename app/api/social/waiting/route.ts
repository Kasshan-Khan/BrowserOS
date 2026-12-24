import { getSession } from '@/lib/auth/session';
import { handleApiError, ok, unauthorized } from '@/lib/api';
import { peopleOf } from '@/lib/desktop-boot';

// GET /api/social/waiting — Friends with unread messages, and friend requests
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();
  try {
    return ok(await peopleOf(session.userId));
  } catch (error) {
    return handleApiError(error);
  }
}
