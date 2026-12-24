import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { deleteComment, setResolved } from '@/lib/docs/comments';
import { updateCommentSchema } from '@/lib/validations/fs';
import { emitDocEvent, Events } from '@/lib/socket/server';
import { noContent, unauthorized, handleApiError } from '@/lib/api';

type Params = { params: Promise<{ nodeId: string; commentId: string }> };

// PATCH /api/fs/:nodeId/comments/:commentId — Resolve a thread, or open it again
export async function PATCH(request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId, commentId } = await params;
    const { resolved } = updateCommentSchema.parse(await request.json());
    await setResolved(session.userId, nodeId, commentId, resolved);
    emitDocEvent(nodeId, Events.DOC_COMMENTS_CHANGED, { nodeId });
    return noContent();
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/fs/:nodeId/comments/:commentId — Delete a comment (a whole thread, when it started one)
export async function DELETE(_request: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { nodeId, commentId } = await params;
    await deleteComment(session.userId, nodeId, commentId);
    emitDocEvent(nodeId, Events.DOC_COMMENTS_CHANGED, { nodeId });
    return noContent();
  } catch (error) {
    return handleApiError(error);
  }
}
