import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { listVersions } from '@/lib/vfs/versions';
import { ok, unauthorized, handleApiError } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string }> };

// GET /api/fs/:nodeId/versions — Earlier versions of a file (needs edit access)
export async function GET(_request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    return ok(await listVersions(session.userId, nodeId));
  } catch (error) {
    return handleApiError(error);
  }
}
