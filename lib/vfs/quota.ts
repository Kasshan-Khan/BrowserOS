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

export interface UsageOverview {
  used: number;
  inTrash: number;
  quota: number;
  /** Notes, documents, code: kept as text, and not counted against the quota */
  text: { bytes: number; items: number };
  largest: Array<{ id: string; name: string; type: 'FILE'; parentId: string | null; mimeType: string | null; storageKey: string | null; size: number; path: string }>;
}

export async function usageOverview(ownerId: string): Promise<UsageOverview> {
  const [usage, text, largest] = await Promise.all([
    storageUsage(ownerId),
    prisma.fsNode.aggregate({ where: { ownerId, type: 'FILE', storageKey: null, isDeleted: false }, _sum: { size: true }, _count: true }),
    prisma.fsNode.findMany({
      where: { ownerId, type: 'FILE', isDeleted: false, size: { gt: 0 } },
      orderBy: { size: 'desc' },
      take: 8,
      select: { id: true, name: true, type: true, parentId: true, mimeType: true, storageKey: true, size: true, path: true },
    }),
  ]);
  return { ...usage, text: { bytes: text._sum.size ?? 0, items: text._count }, largest: largest as UsageOverview['largest'] };
}

/** Refuses an upload or copy that would not fit in the owner's space. */
export async function assertSpace(ownerId: string, bytes: number, actingUserId: string): Promise<void> {
  const { used, inTrash, quota } = await storageUsage(ownerId);
  if (used + bytes <= quota) return;
  const limit = `${Math.round(quota / 1024 / 1024)} MB per user`;
  if (ownerId !== actingUserId) throw new VfsError(`The owner of this folder has no upload space left (${limit})`, 413);
  throw new VfsError(`Upload space is full (${limit})${inTrash > 0 ? '. Emptying the Trash frees some' : ''}`, 413);
}

// Text is kept in the database, which is small on the free plan, and anyone can
// become a guest without giving a name: so what a guest makes is limited.
const GUEST_BYTES = 3 * 1024 * 1024; // files, Trash and earlier versions together
const GUEST_FILE_BYTES = 1024 * 1024;
const GUEST_ITEMS = 500;

/** Refuses more text from a guest than fits. Never refuses a normal account. */
export async function assertGuestSpace(ownerId: string, bytes: number, { newItems = 0 } = {}): Promise<void> {
  const guest = await prisma.user.findFirst({ where: { id: ownerId, guestUntil: { not: null } }, select: { id: true } });
  if (!guest) return;
  if (newItems <= 1 && bytes > GUEST_FILE_BYTES) throw new VfsError('Files on a guest desktop can be up to 1 MB. Accounts have more space', 413);
  const [files, versions] = await Promise.all([
    prisma.fsNode.aggregate({ where: { ownerId }, _sum: { size: true }, _count: true }),
    prisma.fileVersion.aggregate({ where: { node: { ownerId } }, _sum: { size: true } }),
  ]);
  const used = (files._sum.size ?? 0) + (versions._sum.size ?? 0);
  if (used + bytes > GUEST_BYTES || (newItems > 0 && files._count + newItems > GUEST_ITEMS)) {
    throw new VfsError('This guest desktop is full. Delete files and empty the Trash, or keep the desktop as an account', 413);
  }
}
