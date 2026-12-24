'use client';

import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import type { AppWindowProps } from '@/registry/app-registry';
import { useWindowStore } from '@/store/window.store';
import { createSpreadsheet, findHomeFolder, onFsChanged, spreadsheetTitle } from '@/lib/client/fs';
import { isSpreadsheet, SHEET_EXTENSION } from '@/lib/files';
import type { FsNodeClient } from '@/store/fs.store';
import { SheetEditor, type SheetChartState } from './SheetEditor';

/** Spreadsheets are plain .csv files; formulas are kept in them as they were typed. */
export default function Sheets({ instanceId, appState, onStateChange }: AppWindowProps) {
  const updateTitle = useWindowStore((s) => s.updateTitle);
  const fileId = (appState.fileId as string | undefined) ?? null;

  const open = useCallback((id: string, name: string) => {
    onStateChange({ fileId: id, fileName: name });
    updateTitle(instanceId, spreadsheetTitle(name));
  }, [instanceId, onStateChange, updateTitle]);

  if (!fileId) return <StartScreen onOpen={open} />;
  return (
    <SheetEditor
      key={fileId}
      nodeId={fileId}
      fallbackName={(appState.fileName as string) ?? ''}
      widths={(appState.widths as Record<number, number>) ?? {}}
      onWidths={(widths) => onStateChange({ ...appState, widths })}
      chart={(appState.chart as SheetChartState | undefined) ?? null}
      onChart={(chart) => onStateChange({ ...appState, chart })}
      onLeave={() => { onStateChange({}); updateTitle(instanceId, 'Sheets'); }}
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
        const res = await fetch(`/api/fs?q=${encodeURIComponent(SHEET_EXTENSION)}&limit=30`, { credentials: 'include' });
        if (res.ok) setRecent((await res.json()).data.nodes.filter((n: FsNodeClient) => n.type === 'FILE' && !n.storageKey && isSpreadsheet(n.name)));
      } catch { /* offline: keep what is shown */ }
    };
    void load();
    return onFsChanged(load);
  }, []);

  async function create() {
    setCreating(true);
    setError('');
    try {
      const folder = await findHomeFolder('Documents');
      const node = await createSpreadsheet(folder?.id ?? null);
      onOpen(node.id, node.name);
    } catch (err) {
      setError((err as Error).message || 'Could not create the spreadsheet');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="h-full overflow-auto p-6" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h1 className="text-lg font-semibold">Sheets</h1>
          <button
            onClick={create}
            disabled={creating}
            className="px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
            style={{ background: '#a6e3a1', color: '#11111b' }}
          >
            {creating ? 'Creating…' : 'New spreadsheet'}
          </button>
        </div>
        {error && <p role="alert" className="mb-3 text-sm" style={{ color: '#f38ba8' }}>{error}</p>}
        {recent?.length === 0 && (
          <p className="text-sm leading-relaxed" style={{ color: '#a6adc8' }}>
            Your spreadsheets, and those friends share with you, appear here. They are .csv files, so you can also upload one from Excel or Google Sheets.
          </p>
        )}
        <ul className="space-y-0.5">
          {recent?.map((node) => (
            <li key={node.id}>
              <button onClick={() => onOpen(node.id, node.name)} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-white/5">
                <span className="text-xl">📊</span>
                <span className="flex-1 min-w-0 truncate text-sm">{spreadsheetTitle(node.name)}</span>
                <span className="text-xs flex-shrink-0" style={{ color: '#a6adc8' }}>{format(new Date(node.updatedAt), 'd MMM yyyy, HH:mm')}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
