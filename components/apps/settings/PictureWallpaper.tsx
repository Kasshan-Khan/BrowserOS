'use client';

import { useRef, useState } from 'react';
import { showToast } from '@/components/ui/Toast';
import { ensureHomeFolder, notifyFsChanged } from '@/lib/client/fs';
import { pictureUrl, setPicture } from '@/lib/client/wallpaper';
import { MAX_UPLOAD_BYTES } from '@/lib/files';
import { useDesktopStore } from '@/store/desktop.store';

/** Uploads a picture into the Pictures folder and uses it as the wallpaper. */
export function PictureWallpaper() {
  const picture = pictureUrl(useDesktopStore((s) => s.wallpaper));
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) return showToast({ type: 'error', message: 'Pictures can be up to 10 MB' });
    setBusy(true);
    try {
      const folder = await ensureHomeFolder('Pictures');
      const form = new FormData();
      form.append('file', file);
      if (folder) form.append('parentId', folder.folder.id);
      const res = await fetch('/api/fs/upload', { method: 'POST', credentials: 'include', body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok) return showToast({ type: 'error', message: body?.error ?? 'The picture could not be uploaded' });
      notifyFsChanged();
      await setPicture(body.data.node);
    } catch {
      showToast({ type: 'error', message: 'The picture could not be uploaded: no connection' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h3 className="text-sm font-medium mb-3" style={{ color: '#a6adc8' }}>YOUR OWN PICTURE</h3>
      <div className="flex items-center gap-4">
        {picture && <div role="img" aria-label="Current wallpaper" className="w-32 rounded-xl bg-cover bg-center flex-shrink-0" style={{ height: 80, backgroundImage: `url("${picture}")`, outline: '2px solid #89b4fa', outlineOffset: 2 }} />}
        <div className="space-y-2 text-sm">
          <button onClick={() => input.current?.click()} disabled={busy} className="px-3 py-1.5 rounded-lg disabled:opacity-50" style={{ background: 'rgba(137,180,250,0.15)', color: '#89b4fa' }}>
            {busy ? 'Uploading…' : 'Choose a picture…'}
          </button>
          <p className="text-xs" style={{ color: '#a6adc8' }}>Or right-click a picture in File Explorer and choose “Use as wallpaper”.</p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
        aria-label="Wallpaper picture"
        className="hidden"
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(file); }}
      />
    </div>
  );
}
