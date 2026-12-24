import 'server-only';
import { prisma } from '@/lib/db';
import { redis } from '@/lib/redis';
import { ONLINE_USERS_KEY } from '@/lib/socket/server';
import { CALENDAR_FILE } from '@/lib/files';
import { nodeFor } from '@/lib/vfs';
import { nodeColumns, type NodeInfo } from '@/lib/vfs/tree';
import type { DesktopBoot } from '@/types/desktop';

const DEFAULT_TASKBAR = ['file-explorer', 'terminal', 'text-editor', 'settings'];

export const DEFAULT_LAYOUT = { wallpaper: 'default-gradient', iconLayout: [], taskbarApps: DEFAULT_TASKBAR };

/**
 * Everything the desktop shows first, sent with the page: otherwise the browser
 * would have to ask for each part after the page has loaded, some of them one
 * after the other. Null when it cannot be loaded; the desktop then starts with
 * the defaults and still works.
 */
export async function loadDesktop(userId: string): Promise<DesktopBoot | null> {
  try {
    const [layout, windows, folder, people] = await Promise.all([
      prisma.desktopLayout.findUnique({ where: { userId } }),
      prisma.windowState.findMany({ where: { userId }, orderBy: { zIndex: 'asc' }, omit: { id: true, userId: true, createdAt: true, updatedAt: true } }),
      desktopFolder(userId),
      peopleOf(userId),
    ]);

    const boot = {
      layout: layout ?? DEFAULT_LAYOUT,
      windows,
      ...folder,
      ...people,
    };
    // Dates as text, like in every API response
    return JSON.parse(JSON.stringify(boot)) as DesktopBoot;
  } catch (err) {
    console.error('[Desktop] Could not load the desktop:', err);
    return null;
  }
}

/** The Desktop folder, the home folder it is in, its files, and where the calendar is. */
async function desktopFolder(userId: string) {
  const nodes = await prisma.$queryRaw<Array<NodeInfo & { place: number }>>`
    WITH home AS (
      SELECT * FROM fs_nodes WHERE "ownerId" = ${userId} AND "parentId" IS NULL AND name = 'home' AND type = 'DIRECTORY' AND NOT "isDeleted" LIMIT 1
    ), desktop AS (
      SELECT d.* FROM fs_nodes d JOIN home ON d."parentId" = home.id WHERE d.name = 'Desktop' AND d.type = 'DIRECTORY' AND NOT d."isDeleted" LIMIT 1
    )
    SELECT n.place, ${nodeColumns('n')} FROM (
      SELECT 0 AS place, * FROM home UNION ALL SELECT 1, * FROM desktop
      UNION ALL SELECT 2, f.* FROM fs_nodes f JOIN desktop ON f."parentId" = desktop.id WHERE NOT f."isDeleted"
      UNION ALL SELECT 3, c.* FROM fs_nodes c JOIN home ON c."parentId" = home.id WHERE c.name = ${CALENDAR_FILE} AND c.type = 'FILE' AND NOT c."isDeleted"
    ) n ORDER BY n.place, n.type, n.name`;
  const at = (place: number) => nodes.filter((n) => n.place === place).map(({ place: _place, ...node }) => nodeFor(userId, node));
  const [home] = at(0);
  const [folder] = at(1);
  return { desktop: folder ? { home, folder, files: at(2) } : null, calendarId: at(3)[0]?.id ?? null };
}

/** Who is online, who wrote or sent files while the user was away, and who asks to be a friend. */
export async function peopleOf(userId: string): Promise<Pick<DesktopBoot, 'onlineFriends' | 'waiting'>> {
  const people = await prisma.$queryRaw<Array<{ id: string; name: string; isFriend: boolean; unread: number; files: number }>>`
    SELECT u.id, u."displayName" AS name, f.status = 'ACCEPTED' AS "isFriend",
      (SELECT count(*)::int FROM messages m WHERE m."senderId" = u.id AND m."receiverId" = ${userId} AND NOT m."isRead") AS unread,
      (SELECT count(*)::int FROM file_transfers t WHERE t."senderId" = u.id AND t."receiverId" = ${userId} AND t.status = 'PENDING') AS files
    FROM friendships f JOIN users u ON u.id = CASE WHEN f."userId" = ${userId} THEN f."friendId" ELSE f."userId" END
    WHERE (f.status = 'ACCEPTED' AND ${userId} IN (f."userId", f."friendId")) OR (f.status = 'PENDING' AND f."friendId" = ${userId})`;
  const friends = people.filter((p) => p.isFriend).map((p) => p.id);
  const online = friends.length > 0 ? await redis.smismember(ONLINE_USERS_KEY, ...friends) : [];
  return {
    onlineFriends: friends.filter((_, i) => online[i] === 1),
    waiting: people.filter((p) => !p.isFriend || p.unread > 0 || p.files > 0),
  };
}
