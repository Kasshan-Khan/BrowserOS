'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { AppWindowProps } from '@/registry/app-registry';
import type { FsNodeClient } from '@/store/fs.store';
import { useWindowStore } from '@/store/window.store';
import {
  type Crumb, onFsChanged, notifyFsChanged, openAsText, openNode, deleteNodes, createDocument, createDrawing, createSpreadsheet,
  startNodeDrag, isNodeDrag, isUploadDrag, handleDrop, uploadFiles, nodeIcon, type NodeRef,
} from '@/lib/client/fs';
import { isPicture, setPicture } from '@/lib/client/wallpaper';
import { formatBytes, isCalendar, isSpreadsheet, sortNodes, type SortKey } from '@/lib/files';
import { clearClipboard, downloadNodes, pasteInto, putOnClipboard, useFileClipboard } from '@/lib/client/clipboard';
import { showToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/WindowDialog';
import { useAuthStore } from '@/store/auth.store';
import { ShareDialog } from './ShareDialog';
import { VersionHistory } from '@/components/files/VersionHistory';

// "Shared with me" looks like a folder at the top level, but its contents are
// files and folders in other people's file systems
const SHARED_ID = 'shared-with-me';
const SHARED_NAME = 'Shared with me';

type Access = 'OWNER' | 'EDITOR' | 'VIEWER';

// How folders are shown, remembered on this device
interface View { mode: 'grid' | 'list'; sort: SortKey; descending: boolean }
const VIEW_KEY = 'browseros:explorer-view';
const DEFAULT_VIEW: View = { mode: 'grid', sort: 'name', descending: false };
const SORT_NAMES: Record<SortKey, string> = { name: 'Name', updatedAt: 'Modified', type: 'Type', size: 'Size' };

function savedView(): View {
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}');
    return {
      mode: saved.mode === 'list' ? 'list' : 'grid',
      sort: saved.sort in SORT_NAMES ? saved.sort : 'name',
      descending: saved.descending === true,
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

/** What the folders held last: shown at once when one is opened again, while the current list loads. */
const seenFolders = new Map<string, { nodes: FsNodeClient[]; access: Access }>();
const MAX_SEEN = 100;

function remember(key: string, folder: { nodes: FsNodeClient[]; access: Access }) {
  seenFolders.delete(key);
  seenFolders.set(key, folder);
  if (seenFolders.size > MAX_SEEN) seenFolders.delete(seenFolders.keys().next().value!);
}

/** "New File.txt", or "New File (2).txt" when that is taken. */
function freeName(name: string, taken: Array<{ name: string }>): string {
  const names = new Set(taken.map((n) => n.name));
  const dot = name.lastIndexOf('.');
  const [base, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let free = name;
  for (let i = 2; names.has(free); i++) free = `${base} (${i})${end}`;
  return free;
}

export default function FileExplorer({ instanceId, appState, onStateChange, onClose }: AppWindowProps) {
  const openWindow = useWindowStore((s) => s.openWindow);
  const [nodes, setNodes] = useState<FsNodeClient[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(
    (appState.currentDirId as string) ?? null
  );
  const [breadcrumbs, setBreadcrumbs] = useState<Crumb[]>(
    Array.isArray(appState.breadcrumbs) && appState.breadcrumbs.length > 0
      ? (appState.breadcrumbs as Crumb[])
      : [{ id: null, name: 'Home' }]
  );
  // Where a dragged file would land: a folder id, 'here' (the open folder) or a crumb index
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; nodeId: string | null } | null>(null);
  const [view, setView] = useState<View>(savedView);
  const clipboard = useFileClipboard();
  // Where a selection with Shift starts, and the item the arrow keys move from
  const anchor = useRef<string | null>(null);
  const cursor = useRef<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // What the user may do in the open folder
  const [access, setAccess] = useState<Access>('OWNER');
  const [folderGone, setFolderGone] = useState(false);
  const [sharing, setSharing] = useState<FsNodeClient | null>(null);
  const [removing, setRemoving] = useState<FsNodeClient | null>(null);
  const [history, setHistory] = useState<FsNodeClient | null>(null);
  const userId = useAuthStore((s) => s.user?.id);
  const inShared = currentId === SHARED_ID;
  const canAdd = !inShared && !folderGone && !loadFailed && access !== 'VIEWER';

  // Narrow windows: the path scrolls, keeping the open folder in view
  const crumbsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    crumbsRef.current?.scrollTo({ left: crumbsRef.current.scrollWidth });
  }, [breadcrumbs]);

  // Reloads can overlap (a change here, then its live update); only the newest
  // one may set the list, or an older response could undo a rename or move
  const loadSeq = useRef(0);
  const loadDirectory = useCallback(async (dirId: string | null, silent = false) => {
    const seq = ++loadSeq.current;
    const key = `${useAuthStore.getState().user?.id} ${dirId}`;
    if (!silent) {
      const seen = seenFolders.get(key);
      setLoadFailed(false);
      setNodes(seen?.nodes ?? []);
      if (seen) setAccess(seen.access);
      setIsLoading(!seen);
    }
    try {
      const url = dirId === SHARED_ID ? '/api/fs/shared' : dirId ? `/api/fs?parentId=${dirId}` : '/api/fs';
      const res = await fetch(url, { credentials: 'include' });
      if (res.ok) {
        const { data } = await res.json();
        if (seq !== loadSeq.current) return;
        const folder = { nodes: data.nodes ?? [], access: data.access ?? 'OWNER' };
        remember(key, folder);
        setNodes(folder.nodes);
        setAccess(folder.access);
        setFolderGone(false);
        setLoadFailed(false);
      } else if ((res.status === 403 || res.status === 404) && seq === loadSeq.current) {
        // Deleted, or no longer shared with the user
        seenFolders.delete(key);
        setNodes([]);
        setFolderGone(true);
      } else throw new Error(`Status ${res.status}`);
    } catch {
      // A list that is there already stays
      if (seq === loadSeq.current && !silent && !seenFolders.has(key)) setLoadFailed(true);
    } finally {
      if (seq === loadSeq.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDirectory(currentId);
    return onFsChanged(() => loadDirectory(currentId, true));
  }, [currentId, loadDirectory]);

  function navigateTo(node: Pick<FsNodeClient, 'id' | 'name' | 'type' | 'access'>) {
    if (node.type !== 'DIRECTORY') return;
    const next = [...breadcrumbs, { id: node.id, name: node.name }];
    setFolderGone(false);
    if (node.access) setAccess(node.access); // from Shared with me
    setCurrentId(node.id);
    setBreadcrumbs(next);
    onStateChange({ ...appState, currentDirId: node.id, breadcrumbs: next });
    setSelected(new Set());
  }

  function navigateToBreadcrumb(index: number) {
    const crumb = breadcrumbs[index];
    const next = breadcrumbs.slice(0, index + 1);
    setBreadcrumbs(next);
    setFolderGone(false);
    setCurrentId(crumb.id);
    onStateChange({ ...appState, currentDirId: crumb.id, breadcrumbs: next });
    setSelected(new Set());
  }

  async function createNew(type: 'FILE' | 'DIRECTORY') {
    const name = freeName(type === 'FILE' ? 'New File.txt' : 'New Folder', nodes);
    try {
      const res = await fetch('/api/fs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name, type, parentId: currentId }),
      });
      if (res.ok) {
        const { data } = await res.json();
        setNodes((prev) => [...prev, data.node]);
        notifyFsChanged();
        setRenaming(data.node.id);
        setRenameValue(name);
      } else {
        const body = await res.json().catch(() => null);
        showToast({ type: 'error', message: body?.error ?? 'Could not create it' });
      }
    } catch (err) {
      console.error('Failed to create', err);
    }
  }

  async function newFrom(create: (parentId: string | null) => Promise<NodeRef>) {
    try {
      openNode(openWindow, await create(currentId));
    } catch (err) {
      showToast({ type: 'error', message: (err as Error).message || 'Could not create it' });
    }
  }

  async function deleteSelected() {
    const deleted = await deleteNodes(nodes.filter((n) => selected.has(n.id)), access === 'OWNER');
    setNodes((prev) => prev.filter((n) => !deleted.includes(n.id)));
    setSelected(new Set());
  }

  /** Takes something others shared off the user's list. */
  async function removeShared(node: FsNodeClient) {
    try {
      const res = await fetch(`/api/fs/${node.id}/permissions?userId=${userId}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast({ type: 'error', message: body?.error ?? 'Could not remove it' });
      }
      setSelected(new Set());
      notifyFsChanged();
    } catch {
      showToast({ type: 'error', message: 'Could not remove it: no connection' });
    }
  }

  function open(node: FsNodeClient) {
    if (node.type === 'DIRECTORY') navigateTo(node);
    else openNode(openWindow, node);
  }

  /** The menu for an item, or for the folder itself. */
  function showMenu(e: React.MouseEvent, node: FsNodeClient | null) {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: Math.min(e.clientX, window.innerWidth - 220), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 400)), nodeId: node?.id ?? null });
    // On one of several selected items it is for all of them
    if (!node) setSelected(new Set());
    else if (!selected.has(node.id)) selectOnly(node.id);
  }

  function changeView(change: Partial<View>) {
    const next = { ...view, ...change };
    setView(next);
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(next)); } catch { /* private window */ }
  }

  /** A column that is chosen again is sorted the other way round. */
  const sortBy = (sort: SortKey) =>
    changeView({ sort, descending: view.sort === sort ? !view.descending : sort === 'updatedAt' || sort === 'size' });

  function selectOnly(id: string) {
    anchor.current = cursor.current = id;
    setSelected(new Set([id]));
  }

  function selectUpTo(id: string) {
    const ids = sortedNodes.map((n) => n.id);
    const [from, to] = [Math.max(0, ids.indexOf(anchor.current ?? id)), ids.indexOf(id)];
    cursor.current = id;
    setSelected(new Set(ids.slice(Math.min(from, to), Math.max(from, to) + 1)));
  }

  function handleItemClick(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    setContextMenu(null);
    if (e.shiftKey) return selectUpTo(id);
    if (!e.ctrlKey && !e.metaKey) return selectOnly(id);
    anchor.current = cursor.current = id;
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  }

  function startRename(node: FsNodeClient) {
    setRenaming(node.id);
    setRenameValue(node.name);
  }

  const selectedNodes = () => sortedNodes.filter((n) => selected.has(n.id));
  const cut = () => { if (canAdd) putOnClipboard('cut', selectedNodes()); };
  const copy = () => putOnClipboard('copy', selectedNodes());
  const paste = () => { if (canAdd) void pasteInto(currentId); };

  /** Arrow keys: to the next item, or in the grid to the row above or below. */
  function moveSelection(key: string, extend: boolean) {
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-node]') ?? [])];
    if (items.length === 0) return;
    const at = items.findIndex((el) => el.dataset.node === cursor.current);
    let next = 0;
    if (at >= 0) {
      const columns = view.mode === 'list' ? 1 : Math.max(1, items.filter((el) => el.offsetTop === items[0].offsetTop).length);
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[key]!;
      next = at + step < 0 || at + step >= items.length ? at : at + step;
    }
    const id = items[next].dataset.node!;
    if (extend) selectUpTo(id);
    else selectOnly(id);
    items[next].scrollIntoView({ block: 'nearest' });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select, [role="dialog"] [role="dialog"]') || sharing || removing || history) return;
    const mod = e.ctrlKey || e.metaKey;
    const run = (action: () => void) => { e.preventDefault(); action(); };
    if (mod && !e.altKey && !e.shiftKey) {
      const key = e.key.toLowerCase();
      if (key === 'a') run(() => setSelected(new Set(sortedNodes.map((n) => n.id))));
      else if (key === 'c' && selected.size > 0) run(copy);
      else if (key === 'x' && selected.size > 0) run(cut);
      // Otherwise the browser's own paste, for files from the computer
      else if (key === 'v' && clipboard.nodes.length > 0) run(paste);
      return;
    }
    if (mod || e.altKey) return;
    if (e.key.startsWith('Arrow')) run(() => moveSelection(e.key, e.shiftKey));
    else if (e.key === 'Enter' && onlySelected && !target.closest('button')) run(() => open(onlySelected));
    else if (e.key === 'F2' && onlySelected && actionsFor(onlySelected).rename) run(() => startRename(onlySelected));
    else if (e.key === 'Delete' && selected.size > 0 && canAdd) run(() => void deleteSelected());
    else if (e.key === 'Backspace' && breadcrumbs.length > 1) run(() => navigateToBreadcrumb(breadcrumbs.length - 2));
    else if (e.key === 'Escape') run(() => { setContextMenu(null); setSelected(new Set()); clearClipboard(); });
  }

  /** What can be done with an item, for the context menu and the toolbar. */
  function actionsFor(node: FsNodeClient) {
    const level = inShared ? node.access : access;
    return {
      share: !inShared && level === 'OWNER',
      rename: level !== 'VIEWER',
      history: level !== 'VIEWER' && node.type === 'FILE' && !node.storageKey,
      remove: canAdd, // deleting changes the folder it is in
      removeShared: inShared,
    };
  }

  async function commitRename(id: string) {
    if (!renameValue.trim()) {
      setRenaming(null);
      return;
    }
    try {
      const res = await fetch(`/api/fs/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: renameValue }),
      });
      if (res.ok) {
        const { data } = await res.json();
        setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, ...data.node } : n)));
        notifyFsChanged();
      } else {
        const body = await res.json().catch(() => null);
        if (body?.error) showToast({ type: 'error', message: body.error });
      }
    } catch (err) {
      console.error('Rename failed', err);
    } finally {
      setRenaming(null);
    }
  }

  const renameField = (node: FsNodeClient) => (
    <RenameField value={renameValue} onChange={setRenameValue} onCommit={() => void commitRename(node.id)} onCancel={() => setRenaming(null)} />
  );

  function dropProps(key: string, targetId: string | null) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!isNodeDrag(e) && !isUploadDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = isUploadDrag(e) ? 'copy' : 'move';
        setDropTarget(key);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget((t) => (t === key ? null : t));
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(null);
        if (targetId !== SHARED_ID) handleDrop(e, targetId);
      },
    };
  }

  /** Without this the browser would leave the app to open a file that is dropped here. */
  function refuseUpload(e: React.DragEvent) {
    if (!isUploadDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  }

  function itemDragProps(node: FsNodeClient) {
    return {
      draggable: renaming !== node.id,
      onDragStart: (e: React.DragEvent) => startNodeDrag(e, node),
      ...(node.type === 'DIRECTORY' ? dropProps(node.id, node.id) : {}),
      isDropTarget: dropTarget === node.id,
    };
  }

  const sortedNodes = useMemo(() => sortNodes(nodes, view.sort, view.descending), [nodes, view.sort, view.descending]);
  const cutIds = useMemo(() => new Set(clipboard.mode === 'cut' ? clipboard.nodes.map((n) => n.id) : []), [clipboard]);
  const menuNode = contextMenu && nodes.find((n) => n.id === contextMenu.nodeId);
  const onlySelected = selected.size === 1 ? nodes.find((n) => selected.has(n.id)) : undefined;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="relative flex flex-col h-full outline-none"
      style={{ background: '#1e1e2e', color: '#cdd6f4' }}
      onClick={() => { setContextMenu(null); setSelected(new Set()); }}
      onKeyDown={handleKeyDown}
      onPaste={(e) => {
        const files = Array.from(e.clipboardData.files);
        if (files.length === 0 || !canAdd || (e.target as HTMLElement).closest('input, textarea')) return;
        e.preventDefault();
        void uploadFiles(files, currentId);
      }}
    >
      {/* Toolbar */}
      <div
        className="flex items-center gap-2 px-3 py-2 flex-shrink-0"
        style={{ background: 'rgba(0,0,0,0.2)', borderBottom: '1px solid rgba(255,255,255,0.06)' }}
      >
        <button
          onClick={() => breadcrumbs.length > 1 && navigateToBreadcrumb(breadcrumbs.length - 2)}
          disabled={breadcrumbs.length <= 1}
          className="px-2 py-1 rounded text-sm disabled:opacity-30 hover:bg-white/10"
          title="Back"
        >←</button>

        {/* Breadcrumbs */}
        <div ref={crumbsRef} className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto whitespace-nowrap" style={{ scrollbarWidth: 'none' }}>
          {breadcrumbs.map((crumb, i) => (
            <span key={i} className="flex items-center gap-1 flex-shrink-0">
              {i > 0 && <span style={{ color: '#6c7086' }}>/</span>}
              <button
                onClick={() => navigateToBreadcrumb(i)}
                {...(i < breadcrumbs.length - 1 && crumb.id !== SHARED_ID ? dropProps(`crumb-${i}`, crumb.id) : {})}
                className="text-sm hover:underline truncate max-w-[120px] rounded px-1"
                style={{
                  color: i === breadcrumbs.length - 1 ? '#cdd6f4' : '#89b4fa',
                  background: dropTarget === `crumb-${i}` ? 'rgba(137,180,250,0.25)' : 'transparent',
                }}
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </div>

        {!canAdd && !folderGone && !inShared && (
          <span className="px-2 py-0.5 rounded text-xs flex-shrink-0" style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}>View only</span>
        )}
        {canAdd && <>
        <button onClick={() => createNew('DIRECTORY')} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="New Folder">📁+</button>
        <button onClick={() => createNew('FILE')} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="New File">📄+</button>
        <button onClick={() => void newFrom(createDocument)} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="New document">📃+</button>
        <button onClick={() => void newFrom(createSpreadsheet)} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="New spreadsheet">📊+</button>
        <label className="px-2 py-1 rounded text-xs hover:bg-white/10 cursor-pointer" title="Upload files">
          ⬆
          <input
            type="file"
            multiple
            className="hidden"
            aria-label="Upload files"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length > 0) uploadFiles(files, currentId);
            }}
          />
        </label>
        </>}
        {onlySelected && actionsFor(onlySelected).share && (
          <button onClick={(e) => { e.stopPropagation(); setSharing(onlySelected); }} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="Share">👥</button>
        )}
        {onlySelected && inShared && (
          <button onClick={(e) => { e.stopPropagation(); setRemoving(onlySelected); }} className="px-2 py-1 rounded text-xs hover:bg-red-500/20" style={{ color: '#f38ba8' }} title="Remove from list">✕</button>
        )}
        {selected.size > 0 && canAdd && (
          <button onClick={(e) => { e.stopPropagation(); deleteSelected(); }} className="px-2 py-1 rounded text-xs hover:bg-red-500/20" style={{ color: '#f38ba8' }} title="Delete">🗑</button>
        )}
        {selected.size > 0 && (
          <button onClick={(e) => { e.stopPropagation(); void downloadNodes(selectedNodes()); }} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="Download">⬇</button>
        )}
        <button
          onClick={() => changeView({ mode: view.mode === 'grid' ? 'list' : 'grid' })}
          className="px-2 py-1 rounded text-xs hover:bg-white/10"
          title={view.mode === 'grid' ? 'Show as a list' : 'Show as icons'}
        >
          {view.mode === 'grid' ? '≡' : '⊞'}
        </button>
        <button onClick={() => loadDirectory(currentId)} className="px-2 py-1 rounded text-xs hover:bg-white/10" title="Refresh">↻</button>
      </div>

      {/* File grid/list */}
      <div
        className="flex-1 overflow-auto p-3"
        {...(canAdd ? dropProps('here', currentId) : { onDragOver: refuseUpload })}
        onContextMenu={(e) => showMenu(e, null)}
        style={{ outline: dropTarget === 'here' ? '2px dashed rgba(137,180,250,0.5)' : 'none', outlineOffset: -6 }}
      >
        {isLoading ? (
          <div className="flex items-center justify-center h-full" style={{ color: '#a6adc8' }}>Loading…</div>
        ) : loadFailed ? (
          <div role="alert" className="flex flex-col items-center justify-center h-full gap-3 text-sm text-center" style={{ color: '#a6adc8' }}>
            <p>This folder could not be loaded. Check your connection.</p>
            <button onClick={() => loadDirectory(currentId)} className="px-3 py-1.5 rounded-lg" style={{ background: 'rgba(137,180,250,0.15)', color: '#89b4fa' }}>Try again</button>
          </div>
        ) : sortedNodes.length === 0 && currentId !== null ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-center" style={{ color: '#6c7086' }}>
            <span className="text-4xl">{folderGone ? '🚫' : inShared ? '👥' : '📭'}</span>
            <p className="text-sm">
              {folderGone ? 'This folder was deleted or is no longer shared with you'
                : inShared ? 'Files that friends share with you appear here'
                : 'This folder is empty'}
            </p>
          </div>
        ) : view.mode === 'grid' ? (
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))' }}>
            {currentId === null && (
              <div
                className="flex flex-col items-center gap-1 p-2 rounded-lg cursor-default"
                onDoubleClick={() => navigateTo({ id: SHARED_ID, name: SHARED_NAME, type: 'DIRECTORY' })}
              >
                <span className="text-3xl">👥</span>
                <span className="text-xs text-center leading-tight" style={{ color: '#cdd6f4', maxWidth: 80 }}>{SHARED_NAME}</span>
              </div>
            )}
            {sortedNodes.map((node) => (
              <FileGridItem
                key={node.id}
                node={node}
                {...itemDragProps(node)}
                isSelected={selected.has(node.id)}
                isCut={cutIds.has(node.id)}
                nameField={renaming === node.id && renameField(node)}
                onClick={(e) => handleItemClick(e, node.id)}
                onDoubleClick={() => open(node)}
                onContextMenu={(e) => showMenu(e, node)}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-0.5">
            <div className="flex items-center gap-3 px-2 pb-1 text-xs" style={{ color: '#a6adc8' }}>
              <span className="w-5" />
              {(['name', 'updatedAt', 'size'] as const).map((key) => (
                <button
                  key={key}
                  onClick={(e) => { e.stopPropagation(); sortBy(key); }}
                  className={`hover:underline ${key === 'name' ? 'flex-1 text-left' : key === 'size' ? 'w-16 text-right' : 'w-24 text-right hidden sm:block'}`}
                >
                  {SORT_NAMES[key]}{view.sort === key && (view.descending ? ' ↓' : ' ↑')}
                </button>
              ))}
            </div>
            {currentId === null && (
              <div
                className="flex items-center gap-3 px-2 py-1.5 rounded-lg cursor-default text-sm"
                onDoubleClick={() => navigateTo({ id: SHARED_ID, name: SHARED_NAME, type: 'DIRECTORY' })}
              >
                <span>👥</span>
                <span className="flex-1 truncate" style={{ color: '#cdd6f4' }}>{SHARED_NAME}</span>
              </div>
            )}
            {sortedNodes.map((node) => (
              <FileListItem
                key={node.id}
                node={node}
                {...itemDragProps(node)}
                isSelected={selected.has(node.id)}
                isCut={cutIds.has(node.id)}
                nameField={renaming === node.id && renameField(node)}
                onClick={(e) => handleItemClick(e, node.id)}
                onDoubleClick={() => open(node)}
                onContextMenu={(e) => showMenu(e, node)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Status bar */}
      <div
        className="px-3 py-1 text-xs flex-shrink-0"
        style={{ borderTop: '1px solid rgba(255,255,255,0.06)', color: '#6c7086' }}
      >
        {selected.size > 0 ? `${selected.size} selected` : `${sortedNodes.length} ${sortedNodes.length === 1 ? 'item' : 'items'}`}
      </div>

      {/* Context menu */}
      {contextMenu && menuNode && (
        <div
          className="fixed z-50 py-1 rounded-xl text-sm"
          style={{
            left: contextMenu.x, top: contextMenu.y,
            background: 'rgba(17,17,27,0.95)',
            border: '1px solid rgba(255,255,255,0.1)',
            boxShadow: '0 10px 40px rgba(0,0,0,0.6)',
            minWidth: 160,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <CtxMenuItem label="Open" onClick={() => { setContextMenu(null); open(menuNode); }} />
          {menuNode.type === 'FILE' && !menuNode.storageKey && (isSpreadsheet(menuNode.name) || isCalendar(menuNode.name)) && (
            <CtxMenuItem label="Open as text" onClick={() => { setContextMenu(null); openAsText(openWindow, menuNode); }} />
          )}
          {isPicture(menuNode) && (
            <CtxMenuItem label="Use as wallpaper" onClick={() => { setContextMenu(null); void setPicture(menuNode); }} />
          )}
          {actionsFor(menuNode).share && (
            <CtxMenuItem label="Share…" onClick={() => { setContextMenu(null); setSharing(menuNode); }} />
          )}
          <CtxMenuItem label="Download" onClick={() => { setContextMenu(null); void downloadNodes(selectedNodes()); }} />
          {canAdd && <CtxMenuItem label="Cut" onClick={() => { setContextMenu(null); cut(); }} />}
          <CtxMenuItem label="Copy" onClick={() => { setContextMenu(null); copy(); }} />
          {actionsFor(menuNode).rename && (
            <CtxMenuItem label="Rename" onClick={() => { setContextMenu(null); startRename(menuNode); }} />
          )}
          {actionsFor(menuNode).history && (
            <CtxMenuItem label="Version history" onClick={() => { setContextMenu(null); setHistory(menuNode); }} />
          )}
          {actionsFor(menuNode).remove && (
            <CtxMenuItem label="Delete" danger onClick={() => { deleteSelected(); setContextMenu(null); }} />
          )}
          {actionsFor(menuNode).removeShared && (
            <CtxMenuItem label="Remove from list" danger onClick={() => { setContextMenu(null); setRemoving(menuNode); }} />
          )}
        </div>
      )}

      {contextMenu && contextMenu.nodeId === null && !folderGone && (
        <div
          className="fixed z-50 py-1 rounded-xl text-sm"
          style={{ left: contextMenu.x, top: contextMenu.y, background: 'rgba(17,17,27,0.95)', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 10px 40px rgba(0,0,0,0.6)', minWidth: 160 }}
          onClick={(e) => { e.stopPropagation(); setContextMenu(null); }}
        >
          {canAdd && <>
            <CtxMenuItem label="New folder" onClick={() => void createNew('DIRECTORY')} />
            <CtxMenuItem label="New file" onClick={() => void createNew('FILE')} />
            <CtxMenuItem label="New document" onClick={() => void newFrom(createDocument)} />
            <CtxMenuItem label="New spreadsheet" onClick={() => void newFrom(createSpreadsheet)} />
            <CtxMenuItem label="New drawing" onClick={() => void newFrom(createDrawing)} />
            {clipboard.nodes.length > 0 && <CtxMenuItem label={clipboard.nodes.length === 1 ? 'Paste' : `Paste ${clipboard.nodes.length} items`} onClick={paste} />}
            <MenuLine />
          </>}
          {(Object.keys(SORT_NAMES) as SortKey[]).map((key) => (
            <CtxMenuItem key={key} label={`Sort by ${SORT_NAMES[key].toLowerCase()}${view.sort === key ? (view.descending ? ' ↓' : ' ↑') : ''}`} onClick={() => sortBy(key)} />
          ))}
          <MenuLine />
          <CtxMenuItem label="Select all" onClick={() => setSelected(new Set(sortedNodes.map((n) => n.id)))} />
        </div>
      )}

      {sharing && <ShareDialog node={sharing} onClose={() => setSharing(null)} />}
      {history && <VersionHistory node={history} onClose={() => setHistory(null)} />}
      {removing && (
        <ConfirmDialog
          title={`Remove "${removing.name}"?`}
          message={`You will no longer have access to it. ${removing.owner?.displayName ?? 'The owner'} keeps the original and can share it again.`}
          confirmLabel="Remove"
          onConfirm={() => removeShared(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

function FileGridItem({ node, isSelected, isCut, nameField, onClick, onDoubleClick, onContextMenu, isDropTarget, ...drag }: {
  node: FsNodeClient;
  draggable: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  isDropTarget: boolean;

  isSelected: boolean;
  isCut: boolean;
  nameField: React.ReactNode;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      {...drag}
      className="flex flex-col items-center gap-1 p-2 rounded-lg cursor-default"
      data-node={node.id}
      aria-selected={isSelected}
      style={{ background: isDropTarget ? 'rgba(137,180,250,0.35)' : isSelected ? 'rgba(137,180,250,0.15)' : 'transparent', opacity: isCut ? 0.5 : 1 }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <span className="text-3xl">{nodeIcon(node)}</span>
      {nameField || (
        <span className="text-xs text-center leading-tight break-all" style={{ color: '#cdd6f4', maxWidth: 80 }}>
          {node.name}
        </span>
      )}
      <ShareNote node={node} center />
    </div>
  );
}

function RenameField({ value, onChange, onCommit, onCancel }: { value: string; onChange: (v: string) => void; onCommit: () => void; onCancel: () => void }) {
  const done = useRef(false); // leaving the field after Enter or Escape is not another answer
  const finish = (fn: () => void) => { if (!done.current) { done.current = true; fn(); } };
  return (
    <input
      autoFocus
      value={value}
      aria-label="New name"
      onFocus={(e) => {
        const dot = e.target.value.lastIndexOf('.');
        e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
      }}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => finish(onCommit)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.stopPropagation();
        finish(e.key === 'Enter' ? onCommit : onCancel);
        e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus(); // the keyboard goes on working
      }}
      className="text-xs text-center w-full rounded px-1 outline-none"
      style={{ background: 'rgba(137,180,250,0.2)', color: '#cdd6f4', border: '1px solid #89b4fa' }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

/** Whose file it is, or that others can see it. */
function ShareNote({ node, center }: { node: FsNodeClient; center?: boolean }) {
  const text = node.owner ? `${node.owner.displayName}${node.access === 'EDITOR' ? '' : ' · view only'}`
    : node.sharedCount ? 'Shared' : null;
  if (!text) return null;
  return (
    <span className={`text-[10px] leading-tight truncate ${center ? 'text-center max-w-[86px]' : 'flex-shrink-0 max-w-[160px]'}`} style={{ color: '#89b4fa' }} title={text}>
      {text}
    </span>
  );
}

function FileListItem({ node, isSelected, isCut, nameField, onClick, onDoubleClick, onContextMenu, isDropTarget, ...drag }: {
  node: FsNodeClient;
  draggable: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  isDropTarget: boolean;

  isSelected: boolean;
  isCut: boolean;
  nameField: React.ReactNode;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      {...drag}
      className="flex items-center gap-3 px-2 py-1.5 rounded-lg cursor-default text-sm"
      data-node={node.id}
      aria-selected={isSelected}
      style={{ background: isDropTarget ? 'rgba(137,180,250,0.35)' : isSelected ? 'rgba(137,180,250,0.15)' : 'transparent', opacity: isCut ? 0.5 : 1 }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <span>{nodeIcon(node)}</span>
      <span className="flex-1 truncate" style={{ color: '#cdd6f4' }}>{nameField || node.name}</span>
      <ShareNote node={node} />
      <span className="text-xs w-24 text-right hidden sm:block" style={{ color: '#a6adc8' }}>{new Date(node.updatedAt).toLocaleDateString()}</span>
      <span className="text-xs w-16 text-right" style={{ color: '#a6adc8' }}>
        {node.type === 'FILE' ? formatBytes(node.size) : ''}
      </span>
    </div>
  );
}

const MenuLine = () => <div className="my-1" style={{ height: 1, background: 'rgba(255,255,255,0.08)' }} />;

function CtxMenuItem({ label, onClick, danger }: { label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left px-3 py-1.5 hover:bg-white/10 transition-colors"
      style={{ color: danger ? '#f38ba8' : '#cdd6f4' }}
    >
      {label}
    </button>
  );
}
