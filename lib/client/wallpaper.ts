import { showToast } from '@/components/ui/Toast';
import { viewerKind } from '@/lib/files';
import type { NodeRef } from '@/lib/client/fs';
import { saveLayout } from '@/lib/client/desktop-sync';
import { useDesktopStore } from '@/store/desktop.store';

// The wallpaper is the name of a built-in one, or "file:" and the id of a picture.

const PREFIX = 'file:';

/** Where the picture is; null for the built-in wallpapers. */
export const pictureUrl = (wallpaper: string): string | null =>
  wallpaper.startsWith(PREFIX) ? `/api/fs/${encodeURIComponent(wallpaper.slice(PREFIX.length))}/download` : null;

export const isPicture = (node: Pick<NodeRef, 'type' | 'mimeType'>) => node.type === 'FILE' && viewerKind(node.mimeType) === 'image';

export async function setPicture(node: Pick<NodeRef, 'id'>): Promise<boolean> {
  useDesktopStore.getState().setWallpaper(PREFIX + node.id);
  const saved = await saveLayout();
  showToast(saved ? { type: 'success', message: 'Wallpaper changed' } : { type: 'error', message: 'The wallpaper was not saved: no connection' });
  return saved;
}
