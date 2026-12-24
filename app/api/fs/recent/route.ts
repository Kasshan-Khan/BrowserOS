import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/auth/session';
import { recentFiles } from '@/lib/vfs';
import { ok, unauthorized, handleApiError } from '@/lib/api';

// GET /api/fs/recent?limit=6 — The user's files that changed last
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const limit = z.coerce.number().int().min(1).max(200).catch(6).parse(request.nextUrl.searchParams.get('limit') ?? 6);
    return ok({ nodes: await recentFiles(session.userId, limit) });
  } catch (error) {
    return handleApiError(error);
  }
}
