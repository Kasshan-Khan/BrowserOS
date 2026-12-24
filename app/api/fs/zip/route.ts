import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/auth/session';
import { zipEntries } from '@/lib/vfs/zip';
import { zip } from '@/lib/zip';
import { contentDisposition } from '@/lib/files';
import { unauthorized, handleApiError } from '@/lib/api';

const idsSchema = z.array(z.string().cuid()).min(1, 'Nothing to download').max(100, 'Too many items at once');

// GET /api/fs/zip?ids=a,b — the files and folders as one zip file
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const ids = idsSchema.parse((new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean));
    const { name, entries } = await zipEntries(session.userId, ids);
    const parts = zip(entries);
    const body = new ReadableStream<Uint8Array>({
      // Reads the next file only when the browser has taken the last one
      async pull(controller) {
        const { done, value } = await parts.next();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel() { await parts.return(undefined); },
    });
    return new NextResponse(body, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': contentDisposition('attachment', `${name}.zip`),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
