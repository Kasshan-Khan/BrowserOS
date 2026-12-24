import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { createNode, listDirectory, nodeFor, searchInFiles, searchNodes } from '@/lib/vfs';
import { createNodeSchema, searchSchema } from '@/lib/validations/fs';
import { audit } from '@/lib/audit';
import { Events } from '@/lib/socket/server';
import { announceNode } from '@/lib/vfs/notify';
import { ok, created, unauthorized, handleApiError, getClientIp } from '@/lib/api';

// GET /api/fs?parentId=xxx — List directory contents
// GET /api/fs?q=query — Search names; with &inside=1 the text in files instead
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q');

    if (q) {
      const input = searchSchema.parse({ q, limit: searchParams.get('limit') ?? 20 });
      const search = searchParams.get('inside') === '1' ? searchInFiles : searchNodes;
      return ok({ nodes: await search(session.userId, input.q, input.limit) });
    }

    const parentId = searchParams.get('parentId') ?? undefined;
    const { nodes, access } = await listDirectory(session.userId, parentId);
    return ok({ nodes, access });
  } catch (error) {
    return handleApiError(error);
  }
}

// POST /api/fs — Create file or directory
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const body = await request.json();
    const input = createNodeSchema.parse(body);

    const node = await createNode({
      ...input,
      userId: session.userId,
    });

    audit({
      userId: session.userId,
      action: 'FS_CREATE',
      resource: `fs_node:${node.id}`,
      metadata: { name: node.name, type: node.type },
      ipAddress: getClientIp(request),
    });

    // Notify all connected devices of everyone who can see it
    announceNode([node.id], Events.FS_NODE_CREATED, node);

    return created({ node: nodeFor(session.userId, node) });
  } catch (error) {
    return handleApiError(error);
  }
}
