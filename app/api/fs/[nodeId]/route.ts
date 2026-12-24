import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { readFile, writeFile, renameNode, deleteNode, nodeFor } from '@/lib/vfs';
import { announceNode, audienceOf, later, notifyFs } from '@/lib/vfs/notify';
import { updateNodeSchema } from '@/lib/validations/fs';
import { audit } from '@/lib/audit';
import { Events, refreshDocRooms } from '@/lib/socket/server';
import { ok, badRequest, noContent, unauthorized, handleApiError, getClientIp } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string }> };

// GET /api/fs/:nodeId — Read node; access is the user's level on it
export async function GET(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    return ok(await readFile(session.userId, nodeId));
  } catch (error) {
    return handleApiError(error);
  }
}

// PATCH /api/fs/:nodeId — Update content or rename
export async function PATCH(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const body = await request.json();
    const input = updateNodeSchema.parse(body);

    let node;

    if (input.name !== undefined) {
      node = await renameNode(session.userId, nodeId, input.name);
      audit({
        userId: session.userId,
        action: 'FS_RENAME',
        resource: `fs_node:${nodeId}`,
        metadata: { newName: input.name },
        ipAddress: getClientIp(request),
      });
    }

    if (input.content !== undefined) {
      node = await writeFile(session.userId, nodeId, input.content);
      audit({
        userId: session.userId,
        action: 'FS_UPDATE',
        resource: `fs_node:${nodeId}`,
        ipAddress: getClientIp(request),
      });
    }

    if (!node) return badRequest('Nothing to change');
    announceNode([nodeId], Events.FS_NODE_UPDATED, node);

    // Without the content: whoever saved it has it
    const { content: _content, ...meta } = node;
    return ok({ node: nodeFor(session.userId, meta) });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/fs/:nodeId — Move to the Trash of its owner
export async function DELETE(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const ids = await deleteNode(session.userId, nodeId);

    audit({
      userId: session.userId,
      action: 'FS_DELETE',
      resource: `fs_node:${nodeId}`,
      ipAddress: getClientIp(request),
    });

    later(async () => {
      const audience = await audienceOf(ids);
      notifyFs(audience, Events.FS_NODE_DELETED, { nodeId });
      await refreshDocRooms(audience, ids);
    });

    return noContent();
  } catch (error) {
    return handleApiError(error);
  }
}
