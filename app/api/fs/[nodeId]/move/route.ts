import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { moveNode, nodeFor } from '@/lib/vfs';
import { audienceOf, later, notifyFs, notifyNode } from '@/lib/vfs/notify';
import { moveNodeSchema } from '@/lib/validations/fs';
import { audit } from '@/lib/audit';
import { Events, refreshDocRooms } from '@/lib/socket/server';
import { ok, unauthorized, handleApiError, getClientIp } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const body = await request.json();
    const input = moveNodeSchema.parse(body);

    const before = audienceOf([nodeId]); // people who see it in the old folder
    const node = await moveNode(session.userId, nodeId, input.newParentId, before);

    audit({
      userId: session.userId,
      action: 'FS_MOVE',
      resource: `fs_node:${nodeId}`,
      metadata: { newParentId: input.newParentId },
      ipAddress: getClientIp(request),
    });

    later(async () => {
      const [saw, sees] = await Promise.all([before, audienceOf([nodeId])]);
      notifyNode(sees, Events.FS_NODE_MOVED, node);
      notifyFs(saw.filter((id) => !sees.includes(id)), Events.FS_NODE_DELETED, { nodeId });
      await refreshDocRooms([...saw, ...sees]);
    });

    return ok({ node: nodeFor(session.userId, node) });
  } catch (error) {
    return handleApiError(error);
  }
}
