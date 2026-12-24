import 'server-only';
import { randomBytes } from 'node:crypto';
import type { User } from '@prisma/client';
import { prisma } from '@/lib/db';
import { redis, RedisKeys } from '@/lib/redis';
import { rateLimitSubject } from '@/lib/client-ip';
import { hashPassword } from '@/lib/auth/password';
import { destroyAllSessions } from '@/lib/auth/end-sessions';
import { deleteObjects } from '@/lib/storage';
import { addGuestFiles } from '@/lib/auth/guest-files';
import { bootstrapUserHomeDirectory } from '@/lib/vfs';
import { GUEST_HOURS } from '@/lib/auth/guest';
import type { SignupInput } from '@/lib/validations/auth';

// "Try it": a desktop without an account, for a day. A guest is an ordinary
// user with an end date and without a way to sign in, so every app works. What
// reaches other people or websites needs an account (see guestRefusal). A guest
// who keeps the desktop turns into a normal account and loses nothing.

/** Per address and day; a class or office can share one address. */
const MAX_PER_ADDRESS = 10;
/** At the same time, to protect the small database of the free plan. */
const MAX_GUESTS = 200;

export class GuestLimitError extends Error {}

export async function createGuest(ip: string): Promise<User> {
  const key = RedisKeys.rateLimitAuth(`guest:${rateLimitSubject(ip)}`);
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 24 * 60 * 60);
  if (count > MAX_PER_ADDRESS) throw new GuestLimitError('You have tried BrowserOS many times today. Create an account to go on.');
  if ((await prisma.user.count({ where: { guestUntil: { gt: new Date() } } })) >= MAX_GUESTS) {
    throw new GuestLimitError('Too many people are trying BrowserOS right now. Create an account, or try again later.');
  }

  const id = randomBytes(6).toString('hex');
  const user = await prisma.user.create({
    data: {
      email: `guest-${id}@guest.invalid`, // .invalid never receives email
      username: `guest_${id}`,
      displayName: 'Guest',
      passwordHash: '!', // not a hash: no password matches it
      guestUntil: new Date(Date.now() + GUEST_HOURS * 60 * 60 * 1000),
    },
  });
  await bootstrapUserHomeDirectory(user.id);
  await addGuestFiles(user.id);
  return user;
}

/** Turns a guest into a normal account; everything on the desktop stays. False when the guest's time is over. */
export async function keepGuest(userId: string, input: SignupInput): Promise<boolean> {
  const passwordHash = await hashPassword(input.password);
  // An expired guest may be being deleted right now, so only one that has time left
  const { count } = await prisma.user.updateMany({
    where: { id: userId, guestUntil: { gt: new Date() } },
    data: { email: input.email, username: input.username, displayName: input.displayName, passwordHash, guestUntil: null },
  });
  if (count === 0) return false;
  // Sessions are cached with the guest's name: the next request loads them again
  const tokens = await redis.smembers(RedisKeys.sessionsByUser(userId));
  if (tokens.length > 0) await redis.del(...tokens.map(RedisKeys.session));
  return true;
}

/** Deletes the stored objects of a user's uploads; their rows go afterwards. */
export async function deleteUploads(userId: string): Promise<void> {
  const stored = await prisma.fsNode.findMany({ where: { ownerId: userId, storageKey: { not: null } }, select: { storageKey: true } });
  if (stored.length > 0) await deleteObjects(stored.map((n) => n.storageKey!));
}

/** Deletes a guest with everything they made. Does nothing for normal accounts. */
export async function deleteGuest(userId: string): Promise<void> {
  const guest = await prisma.user.findFirst({ where: { id: userId, guestUntil: { not: null } }, select: { id: true } });
  if (!guest) return;
  await destroyAllSessions(userId);
  await deleteUploads(userId);
  await prisma.fsNode.deleteMany({ where: { ownerId: userId } }); // versions and comments go with them
  await prisma.user.deleteMany({ where: { id: userId, guestUntil: { not: null } } });
}

export async function deleteExpiredGuests(): Promise<number> {
  const expired = await prisma.user.findMany({ where: { guestUntil: { lt: new Date() } }, select: { id: true }, take: 500 });
  let deleted = 0;
  for (const { id } of expired) {
    try {
      await deleteGuest(id);
      deleted++;
    } catch (err) {
      console.error(`[Guests] Could not delete ${id}:`, err instanceof Error ? err.message : err);
    }
  }
  return deleted;
}
