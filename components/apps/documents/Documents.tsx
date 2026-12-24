'use client';

import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import type { AppWindowProps } from '@/registry/app-registry';
import { useLiveSocket } from '@/hooks/useSocket';
import { useWindowStore } from '@/store/window.store';
import { createDocument, documentTitle, findHomeFolder, onFsChanged } from '@/lib/client/fs';
import { DOC_EXTENSION, isDocument } from '@/lib/docs/format';
import type { FsNodeClient } from '@/store/fs.store';
import { DocumentEditor } from './DocumentEditor';

export default function Documents({ instanceId, appState, onStateChange }: AppWindowProps) {
  const socket = useLiveSocket();
  const updateTitle = useWindowStore((s) => s.updateTitle);
  const fileId = (appState.fileId as string | undefined) ?? null;

  const open = useCallback((id: string, name: string) => {
    onStateChange({ ...appState, fileId: id, fileName: name });
    updateTitle(instanceId, documentTitle(name));
  }, [appState, instanceId, onStateChange, updateTitle]);

  if (!fileId) return <StartScreen onOpen={open} />;
  return (
    <DocumentEditor
      key={fileId}
      nodeId={fileId}
      fallbackName={(appState.fileName as string) ?? ''}
      socket={socket}
      onRenamed={(name) => open(fileId, name)}
      onLeave={() => { onStateChange({}); updateTitle(instanceId, 'Documents'); }}
    />
  );
}

function StartScreen({ onOpen }: { onOpen: (id: string, name: string) => void }) {
  const [recent, setRecent] = useState<FsNodeClient[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`/api/fs?q=${encodeURIComponent(DOC_EXTENSION)}&limit=30`, { credentials: 'include' });
        if (res.ok) setRecent((await res.json()).data.nodes.filter(isDocument));
      } catch { /* offline: keep what is shown */ }
    };
    load();
    return onFsChanged(load);
  }, []);

  async function create() {
    setCreating(true);
    setError('');
    try {
      const folder = await findHomeFolder('Documents');
      const node = await createDocument(folder?.id ?? null);
      onOpen(node.id, node.name);
    } catch (err) {
      setError((err as Error).message || 'Could not create the document');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="h-full overflow-auto p-6" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h1 className="text-lg font-semibold">Documents</h1>
          <button
            onClick={create}
            disabled={creating}
            className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
            style={{ background: '#89b4fa', color: '#11111b' }}
          >
            {creating ? 'Creating…' : 'New document'}
          </button>
        </div>
        {error && <p role="alert" className="mb-3 text-sm" style={{ color: '#f38ba8' }}>{error}</p>}
        {recent?.length === 0 && (
          <p className="text-sm leading-relaxed" style={{ color: '#a6adc8' }}>
            Documents you write, and those friends share with you, appear here. Share one from its toolbar to write it together.
          </p>
        )}
        <ul className="space-y-0.5">
          {recent?.map((node) => (
            <li key={node.id}>
              <button onClick={() => onOpen(node.id, node.name)} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-white/5">
                <span className="text-xl">📃</span>
                <span className="flex-1 min-w-0 truncate text-sm">{documentTitle(node.name)}</span>
                <span className="text-xs flex-shrink-0" style={{ color: '#7f849c' }}>{format(new Date(node.updatedAt), 'd MMM yyyy, HH:mm')}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
