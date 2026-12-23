import type { PermissionLevel } from '@prisma/client';

// ─── Permission hierarchy ─────────────────────────────────────────────────────
// OWNER > EDITOR > VIEWER

const PERMISSION_RANK: Record<PermissionLevel, number> = {
  OWNER: 3,
  EDITOR: 2,
  VIEWER: 1,
};

export function hasPermission(
  userLevel: PermissionLevel,
  required: PermissionLevel
): boolean {
  return PERMISSION_RANK[userLevel] >= PERMISSION_RANK[required];
}

export function canRead(level: PermissionLevel): boolean {
  return hasPermission(level, 'VIEWER');
}

export function canWrite(level: PermissionLevel): boolean {
  return hasPermission(level, 'EDITOR');
}

export function canDelete(level: PermissionLevel): boolean {
  return hasPermission(level, 'OWNER');
}

export function canManagePermissions(level: PermissionLevel): boolean {
  return hasPermission(level, 'OWNER');
}

// ─── Get effective permission for a user on a node ───────────────────────────

import { prisma } from '@/lib/db';
import { levelFromChain, type AccessLink } from '@/lib/vfs/access';

/**
 * The node, then the folders above it up to the top, each with its owner and
 * the level it grants this user. Empty when the node does not exist.
 */
export async function accessChain(userId: string, nodeId: string): Promise<AccessLink[]> {
  return prisma.$queryRaw<AccessLink[]>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId", "ownerId", 0 AS depth FROM fs_nodes WHERE id = ${nodeId}
      UNION ALL
      SELECT p.id, p."parentId", p."ownerId", up.depth + 1
      FROM fs_nodes p JOIN up ON p.id = up."parentId"
      WHERE up.depth < 200
    )
    SELECT up.id, up."ownerId", perm.level::text AS level
    FROM up LEFT JOIN fs_permissions perm ON perm."nodeId" = up.id AND perm."userId" = ${userId}
    ORDER BY up.depth`;
}

/** Owners have OWNER; others get what was shared with them, on the node or a folder above it. */
export async function getEffectivePermission(
  userId: string,
  nodeId: string
): Promise<PermissionLevel | null> {
  return levelFromChain(userId, await accessChain(userId, nodeId));
}

// ─── Assert permission (throws on failure) ────────────────────────────────────

export async function assertPermission(
  userId: string,
  nodeId: string,
  required: PermissionLevel
): Promise<void> {
  const level = await getEffectivePermission(userId, nodeId);

  if (!level || !hasPermission(level, required)) {
    throw new PermissionError();
  }
}

export class PermissionError extends Error {
  readonly code = 'PERMISSION_DENIED';
  constructor(message = 'You do not have permission to do that') {
    super(message);
    this.name = 'PermissionError';
  }
}
