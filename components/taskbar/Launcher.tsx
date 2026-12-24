'use client';

import { useEffect, useRef, useState } from 'react';
import { appRegistry } from '@/registry/app-registry';
import { useDesktopStore } from '@/store/desktop.store';
import { useWindowStore } from '@/store/window.store';
import { openApp, preloadApp } from '@/lib/client/open-app';
import { nodeIcon, openNode, type NodeRef } from '@/lib/client/fs';

/** The start menu: every app, a search field, and the files used last. */
export function Launcher({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<NodeRef[] | null>(null);
  const taskbarApps = useDesktopStore((s) => s.taskbarApps);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const apps = query.trim() ? appRegistry.search(query.trim()) : appRegistry.getAll();
  const files = (recent ?? []).filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    input.current?.focus();
    fetch('/api/fs/recent', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => setRecent(body?.data.nodes ?? []))
      .catch(() => setRecent([]));
  }, []);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!panel.current?.contains(target) && !target.closest('[aria-label="Launcher"]')) onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onClose]);

  const launch = (appId: string) => { openApp(appId); onClose(); };
  const openFile = (file: NodeRef) => { openNode(useWindowStore.getState().openWindow, file); onClose(); };

  function handleKeyDown(e: React.KeyboardEvent) {
    e.stopPropagation(); // not for the window behind
    if (e.key === 'Escape') return onClose();
    if (e.key === 'Enter' && e.target === input.current) {
      if (apps[0]) launch(apps[0].id);
      else if (files[0]) openFile(files[0]);
      return;
    }
    // Arrow keys go through everything that can be opened
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key];
    if (!step || (e.target === input.current && !e.key.endsWith('Down'))) return;
    const items = [...panel.current!.querySelectorAll<HTMLElement>('[data-item]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    if (at + step < 0) input.current?.focus();
    else items[at < 0 ? 0 : Math.min(at + step, items.length - 1)]?.focus();
  }

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="App launcher"
      onKeyDown={handleKeyDown}
      className="fixed left-2 z-[9996] flex flex-col rounded-2xl p-4 gap-3"
      style={{
        bottom: 'calc(var(--taskbar-height) + 8px)',
        width: 'min(420px, calc(100vw - 16px))',
        maxHeight: 'calc(100dvh - 80px)',
        background: 'rgba(17,17,27,0.97)',
        border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: '0 30px 80px rgba(0,0,0,0.7)',
        color: '#cdd6f4',
      }}
    >
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search apps and recent files"
        aria-label="Search apps and recent files"
        className="w-full rounded-lg px-3 py-2 text-sm outline-none"
        style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.1)' }}
      />
      <div className="overflow-y-auto min-h-0 space-y-3">
        <div className="grid grid-cols-4 gap-1">
          {apps.map((app) => (
            <button
              key={app.id}
              data-item
              title={app.description}
              onClick={() => launch(app.id)}
              onPointerEnter={() => preloadApp(app.id)}
              className="flex flex-col items-center gap-1 p-2 rounded-xl hover:bg-white/10 focus:bg-white/10 outline-none"
            >
              <span className="text-3xl">{app.icon}</span>
              <span className="text-xs text-center leading-tight">{app.name}</span>
              {taskbarApps.includes(app.id) && <span className="sr-only">in the taskbar</span>}
            </button>
          ))}
        </div>
        {files.length > 0 && (
          <section aria-labelledby="launcher-recent">
            <h2 id="launcher-recent" className="text-xs font-semibold mb-1 px-1" style={{ color: '#a6adc8' }}>Recent files</h2>
            {files.map((file) => (
              <button
                key={file.id}
                data-item
                onClick={() => openFile(file)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm text-left hover:bg-white/10 focus:bg-white/10 outline-none"
              >
                <span>{nodeIcon(file)}</span>
                <span className="truncate">{file.name}</span>
              </button>
            ))}
          </section>
        )}
        {apps.length === 0 && files.length === 0 && (
          <p className="text-sm text-center py-4" style={{ color: '#a6adc8' }}>Nothing found. Ctrl+Space searches all your files.</p>
        )}
      </div>
    </div>
  );
}
