import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { DEFAULT_LAYOUT } from '@/lib/desktop-boot';
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { emitDesktopEvent, Events } from '@/lib/socket/server';
import { ok, unauthorized, handleApiError, getClientIp } from '@/lib/api';

const layoutSchema = z.object({
  wallpaper: z.string().max(255).regex(/^(file:)?[\w-]+$/).optional(), // a built-in one, or a picture's file id
  iconLayout: z.array(z.object({
    appId: z.string().max(100),
    x: z.number(),
    y: z.number(),
  })).max(200).optional(),
  taskbarApps: z.array(z.string().max(100)).max(20).optional(),
});

// Which browser tab the change comes from; that tab ignores the event about it
const fromSchema = z.object({ from: z.string().max(64).optional() });

// GET /api/desktop/layout — Get desktop layout
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const layout = await prisma.desktopLayout.findUnique({
      where: { userId: session.userId },
    });
    return ok({ layout: layout ?? DEFAULT_LAYOUT });
  } catch (error) {
    return handleApiError(error);
  }
}

// PUT /api/desktop/layout — Update the given parts of the desktop layout
export async function PUT(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const body = await request.json();
    const input = layoutSchema.parse(body);
    const { from } = fromSchema.parse(body);

    const layout = await prisma.desktopLayout.upsert({
      where: { userId: session.userId },
      create: { ...DEFAULT_LAYOUT, ...input, userId: session.userId },
      update: input,
    });

    // Moving icons around is not worth a log entry
    if (input.wallpaper) {
      audit({
        userId: session.userId,
        action: 'DESKTOP_WALLPAPER_CHANGE',
        metadata: { wallpaper: input.wallpaper },
        ipAddress: getClientIp(request),
      });
    }
    emitDesktopEvent(session.userId, Events.DESKTOP_LAYOUT_UPDATED, { layout: input, from });

    return ok({ layout });
  } catch (error) {
    return handleApiError(error);
  }
}
