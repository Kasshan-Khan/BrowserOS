'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { showToast } from '@/components/ui/Toast';
import { nodeIcon, openNode, type NodeRef } from '@/lib/client/fs';
import { openApp } from '@/lib/client/open-app';
import { calculate } from '@/lib/search/calculate';
import { matchParts } from '@/lib/search/snippet';
import { appRegistry } from '@/registry/app-registry';
import { useAuthStore } from '@/store/auth.store';
import { useWindowStore } from '@/store/window.store';

interface Result {
  id: string;
  kind: 'sum' | 'app' | 'setting' | 'file' | 'in file';
  label: string;
  description?: string;
  icon: string;
  action: () => void;
}

type FoundNode = NodeRef & { ownerId: string; path: string; snippet?: string };

const SETTINGS: Array<{ section: string; icon: string; label: string; words: string }> = [
  { section: 'appearance', icon: '🎨', label: 'Wallpaper', words: 'appearance background picture theme' },
  { section: 'desktop', icon: '📌', label: 'Taskbar apps', words: 'pin unpin desktop' },
  { section: 'keyboard', icon: '⌨️', label: 'Keyboard shortcuts', words: 'keys hotkeys' },
  { section: 'storage', icon: '💾', label: 'Storage', words: 'space quota largest files usage' },
  { section: 'account', icon: '👤', label: 'Your account', words: 'name profile email delete account remove close' },
  { section: 'security', icon: '🔒', label: 'Password and devices', words: 'security sessions sign out' },
];

const MIN_INSIDE = 3; // shorter texts are in nearly every file

export function SearchPanel({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [names, setNames] = useState<FoundNode[]>([]);
  const [inside, setInside] = useState<FoundNode[]>([]);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const q = query.trim();

  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => inputRef.current?.focus(), []);

  /** Back to where the user was, unless something was opened. */
  function cancel() {
    onClose();
    before?.focus?.({ preventScroll: true });
  }

  // Files: names first, then what is in them. A new query stops the one before,
  // so late answers never replace newer ones.
  useEffect(() => {
    setSelected(0);
    if (!q) {
      setNames([]); setInside([]); setSearching(false); setFailed(false);
      return;
    }
    const stop = new AbortController();
    setSearching(true);
    const find = async (extra: string): Promise<FoundNode[]> => {
      const res = await fetch(`/api/fs?q=${encodeURIComponent(q)}&limit=6${extra}`, { credentials: 'include', signal: stop.signal });
      if (!res.ok) throw new Error();
      return (await res.json()).data.nodes;
    };
    const timer = setTimeout(async () => {
      try {
        const byName = find('').then((nodes) => { if (!stop.signal.aborted) setNames(nodes); });
        const byText = q.length < MIN_INSIDE ? setInside([]) : find('&inside=1').then((nodes) => { if (!stop.signal.aborted) setInside(nodes); });
        await Promise.all([byName, byText]);
        if (!stop.signal.aborted) setFailed(false);
      } catch {
        if (!stop.signal.aborted) setFailed(true);
      } finally {
        if (!stop.signal.aborted) setSearching(false);
      }
    }, 200);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [q]);

  const results = useMemo((): Result[] => {
    if (!q) return [];
    const me = useAuthStore.getState().user?.id;
    const lower = q.toLowerCase();
    const sum = calculate(q);
    const open = (node: FoundNode) => () => openNode(useWindowStore.getState().openWindow, node);
    const matches = (node: FoundNode) => node.name.toLowerCase().includes(lower);
    return [
      ...(sum === null ? [] : [{
        id: 'sum', kind: 'sum' as const, icon: '🧮', label: `= ${sum}`, description: 'Enter copies the answer',
        action: () => void navigator.clipboard?.writeText(sum).then(
          () => showToast({ type: 'success', message: `Copied ${sum}` }),
          () => showToast({ type: 'error', message: 'The answer could not be copied' }),
        ),
      }]),
      ...appRegistry.search(q).filter((app) => !app.hidden).slice(0, 5).map((app) => ({
        id: `app-${app.id}`, kind: 'app' as const, icon: app.icon, label: app.name, description: app.description, action: () => openApp(app.id),
      })),
      ...SETTINGS.filter((s) => `${s.label} ${s.words}`.toLowerCase().split(' ').some((word) => word.startsWith(lower)) || s.label.toLowerCase().includes(lower)).map((s) => ({
        id: `setting-${s.section}`, kind: 'setting' as const, icon: s.icon, label: s.label, description: 'Settings', action: () => openApp('settings', { section: s.section }),
      })),
      // What was found for the letters typed before, until the new answer is there
      ...names.filter(matches).map((node) => ({
        id: node.id, kind: 'file' as const, icon: nodeIcon(node), label: node.name, description: node.ownerId === me ? node.path : 'Shared with you', action: open(node),
      })),
      ...inside.filter((node) => !matches(node) && node.snippet?.toLowerCase().includes(lower)).map((node) => ({
        id: `in-${node.id}`, kind: 'in file' as const, icon: nodeIcon(node), label: node.name, description: node.snippet, action: open(node),
      })),
    ];
  }, [q, names, inside]);
  const current = Math.min(selected, results.length - 1);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  function choose(result: Result) {
    onClose();
    result.action();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' || (e.key === ' ' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (e.key === 'Tab') e.preventDefault(); // there is nothing else to go to
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) setSelected((current + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && results[current]) {
      e.preventDefault();
      choose(results[current]);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-start justify-center pt-[15vh] px-3"
      style={{ background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }}
      onClick={(e) => e.target === e.currentTarget && cancel()}
      onKeyDown={handleKeyDown}
    >
      <div
        role="dialog" aria-modal="true" aria-label="Search"
        className="w-full max-w-lg rounded-2xl overflow-hidden"
        style={{ background: 'rgba(17,17,27,0.95)', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 30px 80px rgba(0,0,0,0.8)' }}
      >
        <div className="flex items-center px-4 py-3 gap-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <span className="text-lg" aria-hidden>🔍</span>
          <input
            ref={inputRef} type="text" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={200}
            placeholder="Search apps, files, what is in them, or type a sum…"
            role="combobox" aria-label="Search" aria-expanded={results.length > 0} aria-controls="search-results" aria-autocomplete="list"
            aria-activedescendant={results[current] ? `search-${results[current].id}` : undefined}
            className="flex-1 min-w-0 bg-transparent outline-none text-base" style={{ color: '#cdd6f4' }}
          />
          <kbd className="text-xs px-1.5 py-0.5 rounded" style={{ background: 'rgba(255,255,255,0.1)', color: '#a6adc8' }}>ESC</kbd>
        </div>

        <div ref={listRef} id="search-results" role="listbox" aria-label="Results" className={results.length > 0 ? 'py-2 max-h-[50vh] overflow-auto' : ''}>
          {results.map((result, i) => (
            <div
              key={result.id} id={`search-${result.id}`} role="option" aria-selected={i === current}
              onClick={() => choose(result)}
              onMouseMove={() => { if (i !== current) setSelected(i); }}
              className="px-4 py-2.5 flex items-center gap-3 cursor-pointer"
              style={{ background: i === current ? 'rgba(137,180,250,0.12)' : 'transparent', color: '#cdd6f4' }}
            >
              <span className="text-xl w-8 text-center flex-shrink-0" aria-hidden>{result.icon}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate"><Marked text={result.label} query={result.kind === 'in file' ? '' : q} /></p>
                {result.description && (
                  <p className={`text-xs ${result.kind === 'in file' ? 'line-clamp-2 break-words' : 'truncate'}`} style={{ color: '#a6adc8' }}>
                    <Marked text={result.description} query={result.kind === 'in file' ? q : ''} />
                  </p>
                )}
              </div>
              <span className="text-xs px-1.5 py-0.5 rounded flex-shrink-0" style={{ background: 'rgba(255,255,255,0.08)', color: '#a6adc8' }}>{result.kind}</span>
            </div>
          ))}
        </div>

        <div role="status" className={q && results.length > 0 && !failed ? '' : 'py-4 px-4 text-xs'} style={{ color: '#a6adc8' }}>
          {!q && <span aria-hidden>↑↓ Navigate&emsp;↵ Open&emsp;ESC Close</span>}
          {q && failed && 'Files could not be searched. Check your connection.'}
          {q && !failed && results.length === 0 && (searching ? 'Searching…' : `No results for “${q}”`)}
        </div>
      </div>
    </div>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  return matchParts(text, query).map((part, i) => (part.match ? <mark key={i} style={{ background: 'rgba(137,180,250,0.3)', color: 'inherit', borderRadius: 2 }}>{part.text}</mark> : part.text));
}
