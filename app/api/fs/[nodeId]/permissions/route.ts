import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { listAccess, shareNode, unshareNode } from '@/lib/vfs/sharing';
import { grantPermissionSchema } from '@/lib/validations/fs';
import { audit } from '@/lib/audit';
import { emitFsEvent, Events, refreshDocRooms } from '@/lib/socket/server';
import { ok, badRequest, noContent, unauthorized, handleApiError, getClientIp } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string }> };

// GET /api/fs/:nodeId/permissions — Who the item is shared with
export async function GET(_request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    return ok(await listAccess(session.userId, nodeId));
  } catch (error) {
    return handleApiError(error);
  }
}

// POST /api/fs/:nodeId/permissions — Share with a friend, or change their level
export async function POST(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const input = grantPermissionSchema.parse(await request.json());
    const { node, permission, isNew } = await shareNode(session.userId, nodeId, input.userId, input.level);

    await audit({
      userId: session.userId,
      action: 'FS_PERMISSION_GRANT',
      resource: `fs_node:${nodeId}`,
      metadata: { targetUserId: input.userId, level: input.level },
      ipAddress: getClientIp(request),
    });

    if (isNew) emitFsEvent(input.userId, Events.FS_SHARED, { name: node.name, from: session.displayName });
    else emitFsEvent(input.userId, Events.FS_SHARES_CHANGED, {});
    await refreshDocRooms([input.userId]);
    return ok({ permission });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/fs/:nodeId/permissions?userId=xxx — Stop sharing with someone,
// or (with one's own id) remove something others shared
export async function DELETE(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const targetUserId = new URL(request.url).searchParams.get('userId');
    if (!targetUserId) return badRequest('userId is required');

    await unshareNode(session.userId, nodeId, targetUserId);

    await audit({
      userId: session.userId,
      action: 'FS_PERMISSION_REVOKE',
      resource: `fs_node:${nodeId}`,
      metadata: { targetUserId },
      ipAddress: getClientIp(request),
    });

    emitFsEvent(targetUserId, Events.FS_SHARES_CHANGED, {});
    await refreshDocRooms([targetUserId]);
    return noContent();
  } catch (error) {
    return handleApiError(error);
  }
}
