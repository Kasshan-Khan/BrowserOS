'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AppWindowProps } from '@/registry/app-registry';
import { createDrawing, drawingTitle, ensureHomeFolder, onFsChanged } from '@/lib/client/fs';
import { DRAWING_EXTENSION, isDrawing } from '@/lib/files';
import type { FsNodeClient } from '@/store/fs.store';
import { useWindowStore } from '@/store/window.store';
import { DrawingEditor } from './DrawingEditor';

export default function Paint({ instanceId, appState, onStateChange }: AppWindowProps) {
  const updateTitle = useWindowStore((s) => s.updateTitle);
  const fileId = (appState.fileId as string | undefined) ?? null;

  const open = useCallback((id: string, name: string) => {
    onStateChange({ fileId: id, fileName: name });
    updateTitle(instanceId, drawingTitle(name));
  }, [instanceId, onStateChange, updateTitle]);

  if (!fileId) return <StartScreen onOpen={open} />;
  return (
    <DrawingEditor
      key={fileId} nodeId={fileId} fallbackName={(appState.fileName as string) ?? ''}
      onLeave={() => { onStateChange({}); updateTitle(instanceId, 'Paint'); }}
    />
  );
}

function StartScreen({ onOpen }: { onOpen: (id: string, name: string) => void }) {
  const [recent, setRecent] = useState<FsNodeClient[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const load = async () => {
      const res = await fetch(`/api/fs?q=${encodeURIComponent(DRAWING_EXTENSION)}&limit=30`, { credentials: 'include' }).catch(() => null);
      if (res?.ok) setRecent((await res.json()).data.nodes.filter((n: FsNodeClient) => n.type === 'FILE' && !n.storageKey && isDrawing(n.name)));
    };
    void load();
    return onFsChanged(() => void load());
  }, []);

  async function create() {
    setCreating(true);
    setError('');
    try {
      const pictures = await ensureHomeFolder('Pictures');
      const node = await createDrawing(pictures?.folder.id ?? null);
      onOpen(node.id, node.name);
    } catch (err) {
      setError((err as Error).message || 'Could not create the drawing');
      setCreating(false);
    }
  }

  return (
    <div className="h-full overflow-auto p-6" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h1 className="text-lg font-semibold">Paint</h1>
          <button onClick={create} disabled={creating} className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50" style={{ background: '#f5c2e7', color: '#11111b' }}>
            {creating ? 'Creating…' : 'New drawing'}
          </button>
        </div>
        {error && <p role="alert" className="mb-3 text-sm" style={{ color: '#f38ba8' }}>{error}</p>}
        {recent?.length === 0 && <p className="text-sm" style={{ color: '#a6adc8' }}>Your drawings, and those friends share with you, appear here.</p>}
        <ul className="space-y-0.5">
          {recent?.map((node) => (
            <li key={node.id}>
              <button onClick={() => onOpen(node.id, node.name)} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-white/5">
                <span className="text-xl">🎨</span>
                <span className="flex-1 min-w-0 truncate text-sm">{drawingTitle(node.name)}</span>
                <span className="text-xs flex-shrink-0" style={{ color: '#a6adc8' }}>{new Date(node.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
