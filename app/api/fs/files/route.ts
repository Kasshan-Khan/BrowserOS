import { NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { readFolderFiles } from '@/lib/vfs/folder-files';
import { folderFilesSchema } from '@/lib/validations/fs';
import { ok, unauthorized, handleApiError } from '@/lib/api';

// GET /api/fs/files?folderId=xxx — Every text file in a folder and the folders
// in it, with content: what a program in that folder can work with
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  try {
    const { folderId } = folderFilesSchema.parse({ folderId: new URL(request.url).searchParams.get('folderId') ?? undefined });
    return ok(await readFolderFiles(session.userId, folderId ?? null));
  } catch (error) {
    return handleApiError(error);
  }
}
