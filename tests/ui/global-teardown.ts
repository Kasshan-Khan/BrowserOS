import Redis from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { assertLocal, TEST_DOMAIN } from './support';

/** Deletes every user the UI tests created, with their files, sessions and cached state. */
export default async function globalTeardown() {
  assertLocal();
  const prisma = new PrismaClient();
  const redis = new Redis(process.env.REDIS_URL!);
  try {
    const users = await prisma.user.findMany({ where: { email: { endsWith: `@${TEST_DOMAIN}` } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    if (ids.length === 0) return;
    const sessions = await prisma.session.findMany({ where: { userId: { in: ids } }, select: { token: true } });
    for (const s of sessions) await redis.del(`session:${s.token}`, `session_touch:${s.token}`, `session_check:${s.token}`);
    for (const id of ids) {
      await redis.del(`user_sessions:${id}`, `collab:user:${id}:sessions`);
      await redis.srem('online_users', id);
    }
    await prisma.fsNode.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } }); // sessions, friendships, groups and messages cascade
  } finally {
    redis.disconnect();
    await prisma.$disconnect();
  }
}
