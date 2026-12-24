'use client';

import { useEffect, useState } from 'react';
import { nodeIcon, onFsChanged, openNode } from '@/lib/client/fs';
import { openApp } from '@/lib/client/open-app';
import { formatBytes } from '@/lib/files';
import { useWindowStore } from '@/store/window.store';
import type { UsageOverview } from '@/lib/vfs/quota';

export function StorageSettings() {
  const [usage, setUsage] = useState<UsageOverview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let closed = false;
    const load = async () => {
      const res = await fetch('/api/fs/usage', { credentials: 'include' }).catch(() => null);
      if (closed) return;
      if (res?.ok) setUsage((await res.json()).data);
      else setFailed(true);
    };
    void load();
    const stop = onFsChanged(() => void load());
    return () => { closed = true; stop(); };
  }, []);

  if (!usage) return <p className="text-sm" style={{ color: '#a6adc8' }}>{failed ? 'Could not be loaded. Check your connection and open this page again.' : 'Loading…'}</p>;
  const share = Math.min(1, usage.used / usage.quota);
  const color = share > 0.95 ? '#f38ba8' : share > 0.8 ? '#f9e2af' : '#89b4fa';

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Storage</h2>
      <section className="space-y-2">
        <p className="text-sm">Uploaded files: <strong>{formatBytes(usage.used)}</strong> of {formatBytes(usage.quota)}</p>
        <div role="meter" aria-label="Upload space used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} className="h-2 rounded-full overflow-hidden" style={{ background: 'rgba(137,180,250,0.15)' }}>
          <div className="h-full rounded-full" style={{ width: `${share * 100}%`, minWidth: usage.used > 0 ? 4 : 0, background: color }} />
        </div>
        {usage.inTrash > 0 && (
          <p className="text-xs" style={{ color: '#a6adc8' }}>
            {formatBytes(usage.inTrash)} of it is in the Trash. <button onClick={() => openApp('trash')} className="underline" style={{ color: '#89b4fa' }}>Open the Trash</button>
          </p>
        )}
        <p className="text-xs" style={{ color: '#a6adc8' }}>
          {usage.text.items} {usage.text.items === 1 ? 'text file, document or note takes' : 'text files, documents and notes take'} {formatBytes(usage.text.bytes)} more. They do not count towards the limit.
        </p>
      </section>
      {usage.largest.length > 0 && (
        <section>
          <h3 className="text-sm font-medium mb-2" style={{ color: '#a6adc8' }}>Largest files</h3>
          <ul className="space-y-1">
            {usage.largest.map((file) => (
              <li key={file.id}>
                <button onClick={() => openNode(useWindowStore.getState().openWindow, file)} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-left hover:bg-white/10" style={{ background: 'rgba(255,255,255,0.04)' }}>
                  <span>{nodeIcon(file)}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{file.name}</span>
                    <span className="block truncate text-xs" style={{ color: '#a6adc8' }}>{file.path}</span>
                  </span>
                  <span className="tabular-nums" style={{ color: '#a6adc8' }}>{formatBytes(file.size)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
