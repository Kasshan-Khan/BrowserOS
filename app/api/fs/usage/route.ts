import { getSession } from '@/lib/auth/session';
import { handleApiError, ok, unauthorized } from '@/lib/api';
import { usageOverview } from '@/lib/vfs/quota';

// GET /api/fs/usage — How much space the user's files take, and the largest ones
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();
  try {
    return ok(await usageOverview(session.userId));
  } catch (error) {
    return handleApiError(error);
  }
}
