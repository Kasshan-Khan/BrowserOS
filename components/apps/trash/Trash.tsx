'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppWindowProps } from '@/registry/app-registry';
import { nodeIcon, notifyFsChanged, onFsChanged, restoreNode } from '@/lib/client/fs';
import { formatBytes } from '@/lib/files';
import { daysLeft, TRASH_DAYS } from '@/lib/vfs/trash-rules';
import { showToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/WindowDialog';

interface TrashItem {
  id: string;
  name: string;
  type: 'FILE' | 'DIRECTORY';
  mimeType: string | null;
  storageKey: string | null;
  size: number;
  items: number;
  location: string | null;
  deletedAt: string;
  purgeAt: string;
}

interface Usage { used: number; inTrash: number; quota: number }

export default function Trash(_props: AppWindowProps) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<TrashItem | 'all' | null>(null);

  const loadSeq = useRef(0); // only the newest load may set the list
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const res = await fetch('/api/fs/trash', { credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      const { data } = await res.json();
      if (seq !== loadSeq.current) return;
      setItems(data.items);
      setUsage(data.usage);
      setFailed(false);
    } catch {
      if (seq === loadSeq.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    return onFsChanged(load);
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    await action();
    await load();
    setBusy(false);
  }

  async function purge(target: TrashItem | 'all') {
    try {
      const res = await fetch(target === 'all' ? '/api/fs/trash' : `/api/fs/trash/${target.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast({ type: 'error', message: body?.error ?? 'Could not delete it' });
        return;
      }
      notifyFsChanged();
      showToast({ type: 'success', message: target === 'all' ? 'The Trash is empty' : `Deleted "${target.name}" for good` });
    } catch {
      showToast({ type: 'error', message: 'Could not delete it: no connection' });
    }
  }

  const now = new Date();

  return (
    <div className="relative flex flex-col h-full text-sm" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div
        className="flex items-center gap-3 px-4 py-2 flex-shrink-0"
        style={{ background: 'rgba(0,0,0,0.2)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
      >
        <p className="flex-1 text-xs" style={{ color: '#a6adc8' }}>
          Items are deleted for good after {TRASH_DAYS} days
        </p>
        <button
          onClick={() => setConfirming('all')}
          disabled={busy || !items?.length}
          className="px-3 py-1 rounded-lg text-xs font-medium disabled:opacity-40 enabled:hover:bg-red-500/20 flex-shrink-0"
          style={{ color: '#f38ba8' }}
        >
          Empty Trash
        </button>
      </div>

      <div className="flex-1 overflow-auto p-2">
        {items === null ? (
          <Centered icon={failed ? '⚠️' : '🗑️'} text={failed ? 'The Trash could not be loaded' : 'Loading…'} />
        ) : items.length === 0 ? (
          <Centered icon="🗑️" text="The Trash is empty" />
        ) : (
          <ul aria-label="Deleted items" className="space-y-0.5">
            {items.map((item) => {
              const left = daysLeft(new Date(item.purgeAt), now);
              return (
                <li key={item.id} aria-label={item.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-2 rounded-lg hover:bg-white/5">
                  <span className="text-2xl flex-shrink-0">{nodeIcon(item)}</span>
                  <div className="flex-1 min-w-[140px]">
                    <p className="truncate" title={item.name}>{item.name}</p>
                    <p className="text-xs truncate" style={{ color: '#7f849c' }}>
                      {item.location === null ? 'Its folder is gone' : `From ${item.location === '/' ? 'Home' : item.location}`}
                      {' · '}
                      {item.type === 'DIRECTORY' ? `${item.items} ${item.items === 1 ? 'item' : 'items'}` : formatBytes(item.size)}
                      {' · '}
                      {left === 0 ? 'deleted for good soon' : `${left} ${left === 1 ? 'day' : 'days'} left`}
                    </p>
                  </div>
                  <div className="flex gap-1 flex-shrink-0 ml-auto">
                    <button
                      onClick={() => run(() => restoreNode(item))}
                      disabled={busy}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium disabled:opacity-40 hover:bg-white/10"
                      style={{ color: '#89b4fa' }}
                    >
                      Restore
                    </button>
                    <button
                      onClick={() => setConfirming(item)}
                      disabled={busy}
                      className="px-2.5 py-1 rounded-lg text-xs disabled:opacity-40 hover:bg-red-500/20"
                      style={{ color: '#f38ba8' }}
                    >
                      Delete forever
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="px-3 py-1 text-xs flex-shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.06)', color: '#7f849c' }}>
        {items?.length ?? 0} {items?.length === 1 ? 'item' : 'items'}
        {usage && usage.used > 0 && (
          <> · Uploads use {formatBytes(usage.used)} of {formatBytes(usage.quota)}{usage.inTrash > 0 && `, ${formatBytes(usage.inTrash)} of it in the Trash`}</>
        )}
      </div>

      {confirming && (
        <ConfirmDialog
          title={confirming === 'all' ? 'Empty the Trash?' : `Delete "${confirming.name}" forever?`}
          message={confirming === 'all'
            ? 'Everything in the Trash will be deleted for good. This cannot be undone.'
            : 'It will be deleted for good. This cannot be undone.'}
          confirmLabel={confirming === 'all' ? 'Empty Trash' : 'Delete forever'}
          onConfirm={() => run(() => purge(confirming))}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

function Centered({ icon, text }: { icon: string; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-2" style={{ color: '#7f849c' }}>
      <span className="text-4xl">{icon}</span>
      <p>{text}</p>
    </div>
  );
}
