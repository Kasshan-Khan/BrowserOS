import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { redis } from '@/lib/redis';

export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 5000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)),
  ]);
}

async function check(probe: () => Promise<unknown>): Promise<boolean> {
  try {
    await withTimeout(probe());
    return true;
  } catch {
    return false;
  }
}

/**
 * Liveness check for uptime monitors and the keep-alive workflow.
 * Touching the database also keeps a free Supabase project from pausing.
 * Reports only up/down so nothing about the setup is exposed.
 */
export async function GET() {
  const [database, cache] = await Promise.all([
    check(() => prisma.$queryRaw`SELECT 1`),
    check(() => redis.ping()),
  ]);
  const healthy = database && cache;

  return NextResponse.json(
    { status: healthy ? 'ok' : 'degraded', database: database ? 'up' : 'down', redis: cache ? 'up' : 'down' },
    { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
