import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { emptyTrash, listTrash } from '@/lib/vfs/trash';
import { storageUsage } from '@/lib/vfs/quota';
import { audit } from '@/lib/audit';
import { emitFsEvent, Events } from '@/lib/socket/server';
import { ok, unauthorized, handleApiError, getClientIp } from '@/lib/api';

// GET /api/fs/trash — What the user deleted, and how much upload space is used
export async function GET() {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const [items, usage] = await Promise.all([listTrash(session.userId), storageUsage(session.userId)]);
    return ok({ items, usage });
  } catch (error) {
    return handleApiError(error);
  }
}

// DELETE /api/fs/trash — Empty the Trash: deletes everything in it for good
export async function DELETE(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const purged = await emptyTrash(session.userId);

    await audit({
      userId: session.userId,
      action: 'FS_PURGE',
      metadata: { all: true, purged },
      ipAddress: getClientIp(request),
    });

    emitFsEvent(session.userId, Events.FS_NODE_DELETED, {});
    return ok({ purged });
  } catch (error) {
    return handleApiError(error);
  }
}
