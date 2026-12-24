'use client';

import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { format, isToday, isYesterday } from 'date-fns';
import { WindowDialog } from '@/components/ui/WindowDialog';
import { showToast } from '@/components/ui/Toast';
import { notifyFsChanged } from '@/lib/client/fs';
import { formatBytes } from '@/lib/files';
import { DOC_EXTENSION, parseDocument } from '@/lib/docs/format';

const DocumentPreview = lazy(() => import('@/components/apps/documents/DocumentPreview'));

interface Version {
  id: string;
  size: number;
  savedAt: string;
  author: string | null;
}

const CURRENT = 'current';

function when(iso: string): string {
  const date = new Date(iso);
  const time = format(date, 'HH:mm');
  if (isToday(date)) return `Today, ${time}`;
  if (isYesterday(date)) return `Yesterday, ${time}`;
  return `${format(date, 'd MMM yyyy')}, ${time}`;
}

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { credentials: 'include', ...init });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? 'Try again');
  return body.data;
}

/** Earlier versions of a file: look at one, or bring it back. */
export function VersionHistory({ node, onClose }: { node: { id: string; name: string }; onClose: () => void }) {
  const [current, setCurrent] = useState<Omit<Version, 'id'> | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [selected, setSelected] = useState<string>(CURRENT);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const isDoc = node.name.endsWith(DOC_EXTENSION) && !!parseDocument(text);

  useEffect(() => {
    getJson(`/api/fs/${node.id}/versions`)
      .then((data) => {
        setCurrent(data.current);
        setVersions(data.versions);
      })
      .catch((err: Error) => setError(err.message));
  }, [node.id]);

  useEffect(() => {
    let stale = false;
    setText(null);
    const url = selected === CURRENT ? `/api/fs/${node.id}` : `/api/fs/${node.id}/versions/${selected}`;
    getJson(url)
      .then((data) => { if (!stale) setText((data.version ?? data.node).content ?? ''); })
      .catch((err: Error) => { if (!stale) setError(err.message); });
    return () => { stale = true; };
  }, [node.id, selected]);

  const restore = useCallback(async () => {
    setRestoring(true);
    try {
      await getJson(`/api/fs/${node.id}/versions/${selected}`, { method: 'POST' });
      notifyFsChanged();
      showToast({ type: 'success', message: `"${node.name}" is back to the earlier version` });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setRestoring(false);
    }
  }, [node.id, node.name, selected, onClose]);

  const row = (id: string, v: Omit<Version, 'id'>, label?: string) => (
    <button
      key={id}
      onClick={() => setSelected(id)}
      aria-pressed={selected === id}
      className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/5"
      style={{ background: selected === id ? 'rgba(137,180,250,0.15)' : undefined }}
    >
      <div className="font-medium">{label ?? when(v.savedAt)}</div>
      <div className="text-xs truncate" style={{ color: '#a6adc8' }}>
        {label ? when(v.savedAt) : formatBytes(v.size)}{v.author ? ` · ${v.author}` : ''}
      </div>
    </button>
  );

  return (
    <WindowDialog title={`Version history of "${node.name}"`} onClose={onClose} wide>
      {error && <p role="alert" className="mb-3" style={{ color: '#f38ba8' }}>{error}</p>}
      <div className="flex flex-col sm:flex-row gap-3" style={{ height: 'min(420px, 60vh)' }}>
        <div className="sm:w-52 max-h-36 sm:max-h-none flex-shrink-0 overflow-y-auto space-y-0.5" role="group" aria-label="Versions">
          {current && row(CURRENT, current, 'Now')}
          {versions.map((v) => row(v.id, v))}
          {current && versions.length === 0 && (
            <p className="px-3 py-2 text-xs leading-relaxed" style={{ color: '#a6adc8' }}>
              No earlier versions yet. One is kept when you come back to a file after a few minutes, or when someone else changes it.
            </p>
          )}
        </div>
        <div
          role="region"
          aria-label="Content of this version"
          tabIndex={0}
          className="flex-1 min-h-0 min-w-0 overflow-auto rounded-lg p-3"
          style={{ background: '#11111b', userSelect: 'text' }}
        >
          {text !== null && isDoc
            ? <Suspense fallback={null}><DocumentPreview content={text} /></Suspense>
            : <pre className="text-xs leading-5 whitespace-pre-wrap break-words">{text === null ? 'Loading…' : text || '(empty)'}</pre>}
        </div>
      </div>
      <div className="flex justify-end gap-2 mt-3">
        <button onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/10">Close</button>
        <button
          onClick={restore}
          disabled={selected === CURRENT || restoring || text === null}
          className="px-3 py-1.5 rounded-lg font-medium disabled:opacity-40"
          style={{ background: '#89b4fa', color: '#11111b' }}
        >
          {restoring ? 'Restoring…' : 'Restore this version'}
        </button>
      </div>
    </WindowDialog>
  );
}
