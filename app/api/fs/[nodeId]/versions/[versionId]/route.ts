import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { nodeFor } from '@/lib/vfs';
import { readVersion, restoreVersion } from '@/lib/vfs/versions';
import { audienceOf, notifyNode } from '@/lib/vfs/notify';
import { audit } from '@/lib/audit';
import { Events } from '@/lib/socket/server';
import { ok, unauthorized, handleApiError, getClientIp } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string; versionId: string }> };

// GET /api/fs/:nodeId/versions/:versionId — What the file contained then
export async function GET(_request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId, versionId } = await params;
    const { version } = await readVersion(session.userId, nodeId, versionId);
    return ok({ version: { id: version.id, content: version.content, savedAt: version.savedAt } });
  } catch (error) {
    return handleApiError(error);
  }
}

// POST /api/fs/:nodeId/versions/:versionId — Bring this version back
export async function POST(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId, versionId } = await params;
    const node = await restoreVersion(session.userId, nodeId, versionId);

    await audit({
      userId: session.userId,
      action: 'FS_UPDATE',
      resource: `fs_node:${nodeId}`,
      metadata: { restoredVersion: versionId },
      ipAddress: getClientIp(request),
    });
    notifyNode(await audienceOf([nodeId]), Events.FS_NODE_UPDATED, node);

    return ok({ node: nodeFor(session.userId, node) });
  } catch (error) {
    return handleApiError(error);
  }
}
