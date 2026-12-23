import { getSession } from '@/lib/auth/session';
import { listSharedWithMe } from '@/lib/vfs/sharing';
import { ok, unauthorized, handleApiError } from '@/lib/api';

// GET /api/fs/shared — Files and folders other people shared with the user
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    return ok({ nodes: await listSharedWithMe(session.userId) });
  } catch (error) {
    return handleApiError(error);
  }
}
