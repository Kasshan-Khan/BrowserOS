import { prisma } from '@/lib/db';
import { emitFsEvent } from '@/lib/socket/server';
import { nodeFor } from '@/lib/vfs';
import type { FsNode } from '@prisma/client';

// Live updates for file changes. They go to everyone who can see the item, on
// all their devices: the owner, and the people it or a folder above it is
// shared with.

/** Must be read before a change that takes access away (purge, move). */
export async function audienceOf(nodeIds: string[]): Promise<string[]> {
  if (nodeIds.length === 0) return [];
  const rows = await prisma.$queryRaw<Array<{ userId: string }>>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId", "ownerId" FROM fs_nodes WHERE id = ANY(${nodeIds})
      UNION
      SELECT p.id, p."parentId", p."ownerId" FROM fs_nodes p JOIN up ON p.id = up."parentId"
    )
    SELECT "ownerId" AS "userId" FROM up
    UNION
    SELECT perm."userId" FROM fs_permissions perm JOIN up ON perm."nodeId" = up.id`;
  return rows.map((r) => r.userId);
}

export function notifyNode(userIds: string[], event: string, node: FsNode): void {
  const { content: _content, ...meta } = node; // views reload what they show
  for (const id of new Set(userIds)) emitFsEvent(id, event, { node: nodeFor(id, meta) });
}

/**
 * Tells everyone who can see an item about a change, in the background: whoever
 * made the change does not have to wait until the others are looked up.
 */
export function announceNode(nodeIds: string[], event: string, node: FsNode): void {
  later(async () => notifyNode(await audienceOf(nodeIds), event, node));
}

export function later(work: () => Promise<unknown>): void {
  work().catch((err) => console.error('[Files] Could not tell other devices about a change:', err));
}

export function notifyFs(userIds: string[], event: string, data: Record<string, unknown>): void {
  for (const id of new Set(userIds)) emitFsEvent(id, event, data);
}
