import { prisma } from '@/lib/db';
import { DEFAULT_QUOTA_BYTES } from '@/lib/files';
import { VfsError } from '@/lib/vfs/errors';

// Uploaded files count against their owner's space until they are deleted for
// good: the ones in the Trash still use storage.

export function quotaBytes(): number {
  return Number(process.env.UPLOAD_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES;
}

export async function storageUsage(ownerId: string): Promise<{ used: number; inTrash: number; quota: number }> {
  const groups = await prisma.fsNode.groupBy({
    by: ['isDeleted'],
    where: { ownerId, storageKey: { not: null } },
    _sum: { size: true },
  });
  const sum = (deleted: boolean) => groups.find((g) => g.isDeleted === deleted)?._sum.size ?? 0;
  return { used: sum(false) + sum(true), inTrash: sum(true), quota: quotaBytes() };
}

/** Refuses an upload or copy that would not fit in the owner's space. */
export async function assertSpace(ownerId: string, bytes: number, actingUserId: string): Promise<void> {
  const { used, inTrash, quota } = await storageUsage(ownerId);
  if (used + bytes <= quota) return;
  const limit = `${Math.round(quota / 1024 / 1024)} MB per user`;
  if (ownerId !== actingUserId) throw new VfsError(`The owner of this folder has no upload space left (${limit})`, 413);
  throw new VfsError(`Upload space is full (${limit})${inTrash > 0 ? '. Emptying the Trash frees some' : ''}`, 413);
}
