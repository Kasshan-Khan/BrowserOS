'use client';

import { useEffect, useRef, useState } from 'react';
import { appRegistry } from '@/registry/app-registry';
import { useWindowStore, type WindowInstance } from '@/store/window.store';

/**
 * Alt+` goes through the open windows, most recent first; letting go of Alt
 * opens the chosen one. (Alt+Tab belongs to the computer's own desktop.)
 */
export function WindowSwitcher() {
  const [list, setList] = useState<WindowInstance[] | null>(null);
  const [index, setIndex] = useState(0);
  const state = useRef({ list, index });
  state.current = { list, index };

  useEffect(() => {
    const choose = (at: number) => {
      const chosen = state.current.list?.[at];
      setList(null);
      if (chosen) useWindowStore.getState().restoreWindow(chosen.instanceId);
    };
    const down = (e: KeyboardEvent) => {
      const { list, index } = state.current;
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'Backquote') {
        e.preventDefault();
        const step = e.shiftKey ? -1 : 1;
        if (list) return setIndex((index + step + list.length) % list.length);
        const windows = [...useWindowStore.getState().windows].sort((a, b) =>
          Number(a.isMinimized) - Number(b.isMinimized) || b.zIndex - a.zIndex);
        if (windows.length === 0) return;
        setList(windows);
        // The first is the one in use already
        setIndex(windows.length > 1 && !windows[0].isMinimized ? (step + windows.length) % windows.length : 0);
      } else if (list && e.key === 'Escape') {
        e.preventDefault();
        setList(null);
      }
    };
    const up = (e: KeyboardEvent) => { if (e.key === 'Alt' && state.current.list) choose(state.current.index); };
    const cancel = () => setList(null);
    document.addEventListener('keydown', down, true);
    document.addEventListener('keyup', up, true);
    window.addEventListener('blur', cancel);
    return () => {
      document.removeEventListener('keydown', down, true);
      document.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  if (!list) return null;
  return (
    <div className="fixed inset-0 z-[9997] flex items-center justify-center pointer-events-none">
      <div
        role="listbox"
        aria-label="Open windows"
        className="flex flex-wrap justify-center gap-2 p-3 rounded-2xl max-w-[80vw]"
        style={{ background: 'rgba(17,17,27,0.95)', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 30px 80px rgba(0,0,0,0.8)', color: '#cdd6f4' }}
      >
        {list.map((w, i) => (
          <div
            key={w.instanceId}
            role="option"
            aria-selected={i === index}
            className="flex flex-col items-center gap-2 p-3 rounded-xl w-28"
            style={{ background: i === index ? 'rgba(137,180,250,0.22)' : 'transparent' }}
          >
            <span className="text-4xl">{appRegistry.get(w.appId)?.icon ?? '🪟'}</span>
            <span className="text-xs truncate max-w-full">{w.title}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
