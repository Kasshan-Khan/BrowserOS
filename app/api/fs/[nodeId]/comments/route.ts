import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { addComment, listComments } from '@/lib/docs/comments';
import { createCommentSchema } from '@/lib/validations/fs';
import { emitDocEvent, emitFsEvent, Events } from '@/lib/socket/server';
import { created, ok, unauthorized, handleApiError } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string }> };

// GET /api/fs/:nodeId/comments — Comment threads on a document
export async function GET(_request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    return ok({ threads: await listComments(session.userId, nodeId) });
  } catch (error) {
    return handleApiError(error);
  }
}

// POST /api/fs/:nodeId/comments — Start a thread, or reply (threadId)
export async function POST(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId } = await params;
    const input = createCommentSchema.parse(await request.json());
    const { comment, name, toNotify } = await addComment(session.userId, nodeId, input);

    emitDocEvent(nodeId, Events.DOC_COMMENTS_CHANGED, { nodeId });
    for (const userId of toNotify) emitFsEvent(userId, Events.DOC_COMMENTED, { nodeId, name, from: session.displayName });
    return created({ comment });
  } catch (error) {
    return handleApiError(error);
  }
}
