'use client';

import type { AppWindowProps } from '@/registry/app-registry';
import { viewerKind } from '@/lib/files';

// Shows an uploaded file: images, PDFs, audio and video inline; anything else
// as a download. The bytes come from /api/fs/:id/download (permission-checked).
export default function FileViewer({ appState }: AppWindowProps) {
  const fileId = appState.fileId as string | undefined;
  const fileName = (appState.fileName as string | undefined) ?? 'File';
  const mimeType = appState.mimeType as string | undefined;
  if (!fileId) return <Message text="No file selected" />;

  const src = `/api/fs/${encodeURIComponent(fileId)}/download`;
  const kind = viewerKind(mimeType);

  return (
    <div className="flex flex-col h-full" style={{ background: '#11111b', color: '#cdd6f4' }}>
      <div className="flex items-center gap-2 px-3 py-2 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
        <span className="flex-1 truncate text-sm">{fileName}</span>
        <a href={`${src}?download=1`} className="px-2 py-1 rounded text-xs hover:bg-white/10" style={{ color: '#89b4fa' }}>
          Download
        </a>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto">
        {kind === 'image' && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={fileName} className="max-w-full max-h-full object-contain" />
        )}
        {kind === 'pdf' && <iframe src={src} title={fileName} className="w-full h-full border-0 bg-white" />}
        {kind === 'audio' && <audio src={src} controls className="w-4/5" />}
        {kind === 'video' && <video src={src} controls className="max-w-full max-h-full" />}
        {kind === 'other' && <Message text="This kind of file cannot be shown here." link={`${src}?download=1`} />}
      </div>
    </div>
  );
}

function Message({ text, link }: { text: string; link?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-sm" style={{ color: '#a6adc8' }}>
      <span className="text-4xl">📦</span>
      <p>{text}</p>
      {link && <a href={link} className="px-3 py-1.5 rounded-lg" style={{ background: '#89b4fa', color: '#11111b' }}>Download</a>}
    </div>
  );
}
