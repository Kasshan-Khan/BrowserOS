import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { prisma, sqlTime } from '@/lib/db';
import { z } from 'zod';
import { ok, unauthorized, handleApiError } from '@/lib/api';

const whole = z.number().min(-1e6).max(1e9).transform(Math.round);

const windowStateSchema = z.object({
  instanceId: z.string().max(200),
  appId: z.string().max(100),
  title: z.string().max(255),
  x: whole,
  y: whole,
  width: z.number().min(100).max(1e6).transform(Math.round),
  height: z.number().min(100).max(1e6).transform(Math.round),
  isMinimized: z.boolean(),
  isMaximized: z.boolean(),
  zIndex: whole,
  appState: z.record(z.string(), z.unknown()).default({}),
});

// GET /api/desktop/windows — Get persisted window states
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const windows = await prisma.windowState.findMany({
      where: { userId: session.userId },
      orderBy: { zIndex: 'asc' },
    });
    return ok({ windows });
  } catch (error) {
    return handleApiError(error);
  }
}

// PUT /api/desktop/windows — Batch upsert window states
export async function PUT(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const body = await request.json();
    const windows = z.array(windowStateSchema).max(100).parse(body.windows);

    // Saves the open windows and deletes the closed ones in one statement,
    // however many there are. Windows that did not change are not written.
    // The lock comes first: two tabs saving at once would block each other.
    const now = new Date();
    await prisma.$executeRaw`
      WITH turn AS MATERIALIZED (
        SELECT pg_advisory_xact_lock(hashtextextended(${`windows:${session.userId}`}::text, 0))::text AS held
      ), closed AS (
        DELETE FROM window_states USING turn
        WHERE turn.held IS NOT NULL AND "userId" = ${session.userId} AND "instanceId" <> ALL(${windows.map((w) => w.instanceId)}::text[])
      )
      INSERT INTO window_states AS old (id, "userId", "instanceId", "appId", title, x, y, width, height, "isMinimized", "isMaximized", "zIndex", "appState", "createdAt", "updatedAt")
      SELECT gen_random_uuid()::text, ${session.userId}, w."instanceId", w."appId", w.title, w.x, w.y, w.width, w.height, w."isMinimized", w."isMaximized", w."zIndex", w."appState", ${sqlTime(now)}, ${sqlTime(now)}
      FROM turn, jsonb_to_recordset(${JSON.stringify(windows)}::jsonb) AS w(
        "instanceId" text, "appId" text, title text, x int, y int, width int, height int, "isMinimized" boolean, "isMaximized" boolean, "zIndex" int, "appState" jsonb)
      WHERE turn.held IS NOT NULL
      ON CONFLICT ("userId", "instanceId") DO UPDATE SET
        title = excluded.title, x = excluded.x, y = excluded.y, width = excluded.width, height = excluded.height,
        "isMinimized" = excluded."isMinimized", "isMaximized" = excluded."isMaximized", "zIndex" = excluded."zIndex",
        "appState" = excluded."appState", "updatedAt" = excluded."updatedAt"
      WHERE (old.title, old.x, old.y, old.width, old.height, old."isMinimized", old."isMaximized", old."zIndex", old."appState")
        IS DISTINCT FROM (excluded.title, excluded.x, excluded.y, excluded.width, excluded.height, excluded."isMinimized", excluded."isMaximized", excluded."zIndex", excluded."appState")`;

    return ok({ message: 'Window states saved' });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/desktop/windows?instanceId=xxx
export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { searchParams } = new URL(request.url);
    const instanceId = searchParams.get('instanceId');

    if (instanceId) {
      await prisma.windowState.deleteMany({
        where: { userId: session.userId, instanceId },
      });
    } else {
      // Clear all windows
      await prisma.windowState.deleteMany({
        where: { userId: session.userId },
      });
    }

    return ok({ message: 'Deleted' });
  } catch (error) {
    return handleApiError(error);
  }
}
