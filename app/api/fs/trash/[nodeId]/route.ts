import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { purgeNode, restoreNode } from '@/lib/vfs/trash';
import { audienceOf, notifyNode } from '@/lib/vfs/notify';
import { audit } from '@/lib/audit';
import { emitFsEvent, Events } from '@/lib/socket/server';
import { ok, unauthorized, handleApiError, getClientIp } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string }> };

// POST /api/fs/trash/:nodeId — Restore an item
export async function POST(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const { node, ids, relocated } = await restoreNode(session.userId, nodeId);

    await audit({
      userId: session.userId,
      action: 'FS_RESTORE',
      resource: `fs_node:${nodeId}`,
      ipAddress: getClientIp(request),
    });

    notifyNode(await audienceOf(ids), Events.FS_NODE_CREATED, node);
    const { content: _content, ...restored } = node;
    return ok({ node: restored, relocated });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/fs/trash/:nodeId — Delete an item for good
export async function DELETE(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const purged = await purgeNode(session.userId, nodeId);

    await audit({
      userId: session.userId,
      action: 'FS_PURGE',
      resource: `fs_node:${nodeId}`,
      metadata: { purged },
      ipAddress: getClientIp(request),
    });

    emitFsEvent(session.userId, Events.FS_NODE_DELETED, { nodeId });
    return ok({ purged });
  } catch (error) {
    return handleApiError(error);
  }
}
