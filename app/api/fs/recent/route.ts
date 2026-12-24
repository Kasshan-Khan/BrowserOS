import { getSession } from '@/lib/auth/session';
import { recentFiles } from '@/lib/vfs';
import { ok, unauthorized, handleApiError } from '@/lib/api';

// GET /api/fs/recent — The user's files that changed last
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    return ok({ nodes: await recentFiles(session.userId) });
  } catch (error) {
    return handleApiError(error);
  }
}
