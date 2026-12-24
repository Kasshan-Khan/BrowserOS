import 'server-only';
import { redis, RedisKeys, TTL } from '@/lib/redis';
import { prisma } from '@/lib/db';
import type { User } from '@prisma/client';
import type { SessionPayload } from '@/types/auth';

// Push the DB expiry forward at most once per hour per session.
const DB_TOUCH_INTERVAL_MS = 3600_000;
// Re-check a cached session against the database at most this often, so a
// deactivated user or a deleted session stops working within this time.
const SESSION_RECHECK_MS = 300_000;

const SESSION_USER = { id: true, email: true, username: true, displayName: true, role: true, avatarUrl: true, guestUntil: true } as const;
export type SessionUser = Pick<User, keyof typeof SESSION_USER>;

export const sessionPayload = (user: SessionUser, sessionId: string): SessionPayload => ({
  userId: user.id,
  sessionId,
  email: user.email,
  username: user.username,
  displayName: user.displayName,
  role: user.role,
  avatarUrl: user.avatarUrl,
  guestUntil: user.guestUntil?.toISOString() ?? null,
});

const guestIsOver = (guestUntil: string | Date | null | undefined) => !!guestUntil && new Date(guestUntil) < new Date();

/**
 * What Redis keeps about a session. The two times are part of it, so that a
 * normal request needs one Redis command: every API call goes through here.
 */
interface CachedSession {
  payload: SessionPayload;
  /** When the database last confirmed the session (ms) */
  checkedAt: number;
  /** When the expiry in the database was last moved forward (ms) */
  touchedAt: number;
}

function parseCached(raw: string): CachedSession {
  const { checkedAt = 0, touchedAt = 0, ...payload } = JSON.parse(raw);
  return { payload, checkedAt, touchedAt };
}

const serialize = ({ payload, checkedAt, touchedAt }: CachedSession) => JSON.stringify({ ...payload, checkedAt, touchedAt });

/** Remembers a session that was just created or read from the database. */
export async function cacheSession(token: string, payload: SessionPayload): Promise<void> {
  const now = Date.now();
  await redis
    .pipeline()
    .setex(RedisKeys.session(token), TTL.SESSION, serialize({ payload, checkedAt: now, touchedAt: now }))
    .sadd(RedisKeys.sessionsByUser(payload.userId), token)
    .expire(RedisKeys.sessionsByUser(payload.userId), TTL.SESSION)
    .exec();
}

/** After the user's details changed: puts them in the sessions Redis keeps, on every device. */
export async function updateCachedSessions(user: SessionUser): Promise<void> {
  const tokens = await redis.smembers(RedisKeys.sessionsByUser(user.id));
  if (tokens.length === 0) return;
  const found = await redis.mget(tokens.map(RedisKeys.session));
  const pipeline = redis.pipeline();
  tokens.forEach((token, i) => {
    if (!found[i]) return;
    const cached = parseCached(found[i]);
    // XX: not if it ended in the meantime
    pipeline.set(RedisKeys.session(token), serialize({ ...cached, payload: sessionPayload(user, cached.payload.sessionId) }), 'EX', TTL.SESSION, 'XX');
  });
  await pipeline.exec();
}

/**
 * Resolve a session token to its payload, without touching cookies, so it can
 * be used from route handlers and from the Socket.IO server alike.
 *
 * Fast path: Redis. Slow path: the database (e.g. after a Redis flush), which
 * re-populates Redis. Each successful lookup slides the expiry forward in
 * Redis and (throttled) in the database, so active users stay signed in.
 */
export async function resolveSessionToken(token: string): Promise<SessionPayload | null> {
  if (!token) return null;

  const raw = await redis.getex(RedisKeys.session(token), 'EX', TTL.SESSION);
  if (raw) {
    const cached = parseCached(raw);
    if (guestIsOver(cached.payload.guestUntil) || !(await refreshIfDue(token, cached, true))) return null;
    return cached.payload;
  }

  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!session || session.expiresAt < new Date() || !session.user.isActive || guestIsOver(session.user.guestUntil)) {
    return null;
  }

  const payload = sessionPayload(session.user, session.id);
  await cacheSession(token, payload);
  await touchDbSession(token);

  return payload;
}

/**
 * Whether the token still names a live session, without extending it.
 * Used to drop long-lived socket connections whose session has ended.
 */
export async function isSessionTokenValid(token: string): Promise<boolean> {
  if (!token) return false;
  const raw = await redis.get(RedisKeys.session(token));
  if (!raw) return false;
  const cached = parseCached(raw);
  return !guestIsOver(cached.payload.guestUntil) && refreshIfDue(token, cached, false);
}

/**
 * The Redis copy of a session is trusted for SESSION_RECHECK_MS; after that the
 * database is asked whether the session still exists and the user is still
 * active. If not, the cached session is removed and the result is false.
 */
async function refreshIfDue(token: string, cached: CachedSession, touch: boolean): Promise<boolean> {
  const now = Date.now();
  if (now - cached.checkedAt < SESSION_RECHECK_MS) return true;

  let user: SessionUser | null;
  try {
    const row = await prisma.session.findUnique({
      where: { token },
      select: { user: { select: { ...SESSION_USER, isActive: true } } },
    });
    user = row?.user.isActive ? row.user : null;
  } catch (err) {
    // Database unreachable: keep the user signed in and check again next time
    console.error('[Session] Could not re-check session:', err);
    return true;
  }

  if (!user) {
    await redis
      .pipeline()
      .del(RedisKeys.session(token))
      .srem(RedisKeys.sessionsByUser(cached.payload.userId), token)
      .exec();
    return false;
  }

  const touchDue = touch && now - cached.touchedAt >= DB_TOUCH_INTERVAL_MS;
  if (touchDue) await touchDbSession(token);
  // XX: only if it is still there, so a device that was signed out a moment ago
  // does not come back
  const next = serialize({ payload: sessionPayload(user, cached.payload.sessionId), checkedAt: now, touchedAt: touchDue ? now : cached.touchedAt });
  await redis.set(RedisKeys.session(token), next, 'EX', TTL.SESSION, 'XX');
  if (touchDue) await redis.expire(RedisKeys.sessionsByUser(cached.payload.userId), TTL.SESSION);
  return true;
}

async function touchDbSession(token: string): Promise<void> {
  try {
    await prisma.session.updateMany({
      where: { token },
      data: { expiresAt: new Date(Date.now() + TTL.SESSION * 1000), lastSeenAt: new Date() },
    });
  } catch (err) {
    // Never fail a request because the expiry could not be extended
    console.error('[Session] Failed to extend session expiry:', err);
  }
}
