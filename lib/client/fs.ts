// Browser-side file helpers shared by the desktop and File Explorer:
// dragging files between them, moving, opening, and refreshing views.

import type { DragEvent } from 'react';
import { showToast } from '@/components/ui/Toast';
import { DRAWING_EXTENSION, isCalendar, isDrawing, isSpreadsheet, MAX_UPLOAD_BYTES, opensInCode, opensInViewer, SHEET_EXTENSION } from '@/lib/files';
import { DOC_EXTENSION, DOC_MIME, isDocument } from '@/lib/docs/format';
import { useCalendarStore } from '@/store/calendar.store';
import type { WindowInstance } from '@/store/window.store';

export interface NodeRef {
  id: string;
  name: string;
  type: 'FILE' | 'DIRECTORY';
  parentId: string | null;
  ownerId?: string;
  mimeType?: string | null;
  storageKey?: string | null;
}

/** The icon for a file or folder. */
export function nodeIcon(node: Pick<NodeRef, 'name' | 'type' | 'mimeType' | 'storageKey'>): string {
  if (node.type === 'DIRECTORY') return '📁';
  if (!node.storageKey && isSpreadsheet(node.name)) return '📊';
  if (!node.storageKey && isCalendar(node.name)) return '📅';
  if (!node.storageKey && isDrawing(node.name)) return '🎨';
  const m = node.mimeType ?? '';
  if (m === DOC_MIME) return '📃';
  if (m.startsWith('image/')) return '🖼️';
  if (m === 'application/pdf') return '📕';
  if (m.startsWith('audio/')) return '🎵';
  if (m.startsWith('video/')) return '🎬';
  return node.storageKey ? '📦' : '📄';
}

export interface Crumb {
  id: string | null;
  name: string;
}

// ─── Change notifications ─────────────────────────────────────────────────────
// Fired after this tab changes files, and when the server reports a change
// (from this or another device). Views reload their folder when it fires.

const FS_CHANGED = 'browseros:fs-changed';

/** `node`: the item that changed on the server, when it is known. */
export function notifyFsChanged(node?: { id: string; updatedAt?: string }): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FS_CHANGED, { detail: node }));
}

/** Calls fn for every item the server reports as changed; returns the unsubscribe. */
export function onNodeChanged(fn: (node: { id: string; updatedAt?: string }) => void): () => void {
  const handler = (e: Event) => { const node = (e as CustomEvent).detail; if (node?.id) fn(node); };
  window.addEventListener(FS_CHANGED, handler);
  return () => window.removeEventListener(FS_CHANGED, handler);
}

/** Calls fn (at most once per burst of changes); returns the unsubscribe. */
export function onFsChanged(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const handler = () => {
    clearTimeout(timer);
    timer = setTimeout(fn, 150);
  };
  window.addEventListener(FS_CHANGED, handler);
  return () => {
    clearTimeout(timer);
    window.removeEventListener(FS_CHANGED, handler);
  };
}

// ─── Drag and drop ────────────────────────────────────────────────────────────

const DRAG_TYPE = 'application/x-browseros-node';

export function startNodeDrag(e: DragEvent, node: NodeRef): void {
  const ref: NodeRef = { id: node.id, name: node.name, type: node.type, parentId: node.parentId, mimeType: node.mimeType, storageKey: node.storageKey };
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ref));
  e.dataTransfer.effectAllowed = 'move';
}

/** True while a BrowserOS file is being dragged (the data itself is only readable on drop). */
export function isNodeDrag(e: DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes(DRAG_TYPE);
}

/** True while files from the computer are being dragged in. */
export function isUploadDrag(e: DragEvent): boolean {
  return !isNodeDrag(e) && Array.from(e.dataTransfer.types).includes('Files');
}

/** Moves a dropped BrowserOS file, or uploads dropped computer files, into a folder. */
export function handleDrop(e: DragEvent, folderId: string | null): void {
  if (e.dataTransfer.files.length > 0 && !isNodeDrag(e)) {
    uploadFiles(Array.from(e.dataTransfer.files), folderId);
    return;
  }
  const dragged = droppedNode(e);
  if (dragged && dragged.id !== folderId) moveNode(dragged, folderId);
}

// ─── Uploads ──────────────────────────────────────────────────────────────────

/** Uploads files from the computer into a folder; shows progress and errors as toasts. */
export async function uploadFiles(files: File[], parentId: string | null): Promise<void> {
  let uploaded = 0;
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) {
      showToast({ type: 'error', message: `"${file.name}" is larger than 10 MB` });
      continue;
    }
    const form = new FormData();
    form.append('file', file);
    if (parentId) form.append('parentId', parentId);
    try {
      const res = await fetch('/api/fs/upload', { method: 'POST', credentials: 'include', body: form });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast({ type: 'error', message: `"${file.name}": ${body?.error ?? 'upload failed'}` });
        continue;
      }
      uploaded++;
    } catch {
      showToast({ type: 'error', message: `"${file.name}": no connection` });
    }
  }
  if (uploaded > 0) {
    notifyFsChanged();
    showToast({ type: 'success', message: uploaded === 1 ? 'File uploaded' : `${uploaded} files uploaded` });
  }
}

export function droppedNode(e: DragEvent): NodeRef | null {
  try {
    const ref = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as NodeRef;
    return typeof ref?.id === 'string' ? ref : null;
  } catch {
    return null;
  }
}

/**
 * Moves a file or folder; shows the server's message if it is refused.
 * Between two people's files it copies, like dragging to another drive.
 */
export async function moveNode(node: NodeRef, newParentId: string | null): Promise<boolean> {
  if (node.parentId === newParentId || node.id === newParentId) return false;
  try {
    const res = await fetch(`/api/fs/${node.id}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ newParentId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      if (body?.code === 'DIFFERENT_OWNER') return await copyNode(node, newParentId);
      showToast({ type: 'error', message: body?.error ?? `Could not move "${node.name}"` });
      return false;
    }
    notifyFsChanged();
    return true;
  } catch {
    showToast({ type: 'error', message: `Could not move "${node.name}": no connection` });
    return false;
  }
}

async function copyNode(node: NodeRef, newParentId: string | null): Promise<boolean> {
  const res = await fetch(`/api/fs/${node.id}/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ newParentId, newName: node.name }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    showToast({ type: 'error', message: body?.error ?? `Could not copy "${node.name}"` });
    return false;
  }
  notifyFsChanged();
  showToast({ type: 'success', message: `Copied "${node.name}"` });
  return true;
}

// ─── Trash ────────────────────────────────────────────────────────────────────

/** Moves items to the Trash; the message offers to undo it. Returns the ids that were deleted. */
export async function deleteNodes(nodes: Array<Pick<NodeRef, 'id' | 'name'>>, ownTrash = true): Promise<string[]> {
  const deleted: typeof nodes = [];
  for (const node of nodes) {
    try {
      const res = await fetch(`/api/fs/${node.id}`, { method: 'DELETE', credentials: 'include' });
      if (res.ok) {
        deleted.push(node);
        continue;
      }
      const body = await res.json().catch(() => null);
      showToast({ type: 'error', message: `"${node.name}": ${body?.error ?? 'could not be deleted'}` });
    } catch {
      showToast({ type: 'error', message: `"${node.name}": no connection` });
    }
  }
  if (deleted.length > 0) {
    notifyFsChanged();
    const what = deleted.length === 1 ? `"${deleted[0].name}"` : `${deleted.length} items`;
    showToast(ownTrash
      ? {
          type: 'info',
          message: `Moved ${what} to the Trash`,
          action: { label: 'Undo', onClick: () => { for (const node of deleted) void restoreNode(node, true); } },
        }
      : { type: 'info', message: `Moved ${what} to the owner's Trash` });
  }
  return deleted.map((n) => n.id);
}

/** Puts an item from the Trash back; says where it went when that is not where it was. */
export async function restoreNode(node: Pick<NodeRef, 'id' | 'name'>, quiet = false): Promise<boolean> {
  try {
    const res = await fetch(`/api/fs/trash/${node.id}`, { method: 'POST', credentials: 'include' });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      showToast({ type: 'error', message: body?.error ?? `Could not restore "${node.name}"` });
      return false;
    }
    notifyFsChanged();
    const { node: restored, relocated } = body.data;
    if (relocated) showToast({ type: 'success', message: `Its folder is gone, so "${restored.name}" was restored to ${restored.path}`, duration: 6000 });
    else if (restored.name !== node.name) showToast({ type: 'success', message: `Restored as "${restored.name}": the old name is taken`, duration: 6000 });
    else if (!quiet) showToast({ type: 'success', message: `Restored "${restored.name}"` });
    return true;
  } catch {
    showToast({ type: 'error', message: `Could not restore "${node.name}": no connection` });
    return false;
  }
}

// ─── Folders ──────────────────────────────────────────────────────────────────

export async function listFolder(parentId: string | null): Promise<NodeRef[] | null> {
  const res = await fetch(parentId ? `/api/fs?parentId=${parentId}` : '/api/fs', { credentials: 'include' });
  if (!res.ok) return null;
  const { data } = await res.json();
  return data.nodes ?? [];
}

/** A folder in the user's home by name, or home itself when there is none. */
export async function findHomeFolder(name: string): Promise<NodeRef | null> {
  const home = (await listFolder(null))?.find((n) => n.name === 'home' && n.type === 'DIRECTORY');
  if (!home) return null;
  return (await listFolder(home.id))?.find((n) => n.name === name && n.type === 'DIRECTORY') ?? home;
}

/** A folder in the user's home, created if it is missing. */
export async function ensureHomeFolder(name: string): Promise<{ home: NodeRef; folder: NodeRef } | null> {
  const root = await listFolder(null);
  const home = root?.find((n) => n.name === 'home' && n.type === 'DIRECTORY' && n.parentId === null);
  if (!home) return null;
  const inHome = await listFolder(home.id);
  let folder = inHome?.find((n) => n.name === name && n.type === 'DIRECTORY');
  if (!folder) {
    const res = await fetch('/api/fs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ name, type: 'DIRECTORY', parentId: home.id }),
    });
    if (!res.ok) return null;
    folder = (await res.json()).data.node as NodeRef;
  }
  return { home, folder };
}

/** Creates a text file; numbered when the name is taken. */
export async function createTextFile(parentId: string | null, name: string, content = '', mimeType = 'text/plain'): Promise<NodeRef> {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 1; ; i++) {
    const res = await fetch('/api/fs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ name: i > 1 ? `${base} ${i}${ext}` : name, type: 'FILE', parentId, content, mimeType }),
    });
    const body = await res.json().catch(() => null);
    if (res.ok) {
      notifyFsChanged();
      return body.data.node as NodeRef;
    }
    if (res.status !== 409 || i >= 50) throw new Error(body?.error ?? `Could not create "${name}"`);
  }
}

// ─── Documents ────────────────────────────────────────────────────────────────

/** A document's name without its extension. */
export const documentTitle = (name: string) => (name.endsWith(DOC_EXTENSION) ? name.slice(0, -DOC_EXTENSION.length) : name);

export const createDocument = (parentId: string | null) => createTextFile(parentId, `Untitled document${DOC_EXTENSION}`, '', DOC_MIME);

// ─── Spreadsheets ─────────────────────────────────────────────────────────────

export const spreadsheetTitle = (name: string) => (isSpreadsheet(name) ? name.slice(0, -SHEET_EXTENSION.length) : name);

export const createSpreadsheet = (parentId: string | null) => createTextFile(parentId, `Untitled spreadsheet${SHEET_EXTENSION}`, '', 'text/csv');

// ─── Drawings ─────────────────────────────────────────────────────────────────

export const drawingTitle = (name: string) => (isDrawing(name) ? name.slice(0, -DRAWING_EXTENSION.length) : name);

export const createDrawing = (parentId: string | null) => createTextFile(parentId, `Untitled drawing${DRAWING_EXTENSION}`);

// ─── Opening ──────────────────────────────────────────────────────────────────

/** Opens a file in the app for it, or a folder in File Explorer at the given breadcrumbs. */
export function openNode(
  openWindow: (w: Omit<WindowInstance, 'zIndex'>) => void,
  node: NodeRef,
  crumbsToNode: Crumb[] = [{ id: null, name: 'Home' }, { id: node.id, name: node.name }],
): void {
  const at = (n: number) => Math.round(Math.random() * 50 + n);
  if (node.type === 'FILE' && isDocument(node)) {
    openWindow({
      instanceId: `documents-${node.id}`,
      appId: 'documents',
      title: documentTitle(node.name),
      x: at(60), y: at(40), width: 960, height: 680,
      isMinimized: false, isMaximized: false,
      appState: { fileId: node.id, fileName: node.name },
    });
    return;
  }
  if (node.type === 'FILE' && !node.storageKey && isCalendar(node.name)) {
    useCalendarStore.setState({ toImport: { id: node.id, name: node.name } });
    openWindow({
      instanceId: 'calendar', appId: 'calendar', title: 'Calendar',
      x: at(60), y: at(40), width: 920, height: 640,
      isMinimized: false, isMaximized: false, appState: {},
    });
    return;
  }
  if (node.type === 'FILE' && opensInViewer(node)) {
    openWindow({
      // Not named after the file: the window can go on to other pictures
      instanceId: `file-viewer-${node.id}-${Date.now()}`,
      appId: 'file-viewer',
      title: node.name,
      x: at(70), y: at(50), width: 800, height: 600,
      isMinimized: false, isMaximized: false,
      appState: { fileId: node.id, fileName: node.name, mimeType: node.mimeType, parentId: node.parentId },
    });
    return;
  }
  if (node.type === 'DIRECTORY') {
    openWindow({
      instanceId: `file-explorer-${node.id}`,
      appId: 'file-explorer',
      title: node.name,
      x: at(80), y: at(60), width: 900, height: 600,
      isMinimized: false, isMaximized: false,
      appState: { currentDirId: node.id, breadcrumbs: crumbsToNode },
    });
    return;
  }
  if (isSpreadsheet(node.name)) {
    openWindow({
      instanceId: `sheets-${node.id}`,
      appId: 'sheets',
      title: spreadsheetTitle(node.name),
      x: at(60), y: at(40), width: 960, height: 640,
      isMinimized: false, isMaximized: false,
      appState: { fileId: node.id, fileName: node.name },
    });
    return;
  }
  if (isDrawing(node.name)) {
    openWindow({
      instanceId: `paint-${node.id}`,
      appId: 'paint',
      title: drawingTitle(node.name),
      x: at(60), y: at(30), width: 980, height: 700,
      isMinimized: false, isMaximized: false,
      appState: { fileId: node.id, fileName: node.name },
    });
    return;
  }
  if (opensInCode(node.name)) {
    openWindow({
      instanceId: `code-${node.id}`,
      appId: 'code',
      title: node.name,
      x: at(50), y: at(40), width: 1000, height: 680,
      isMinimized: false, isMaximized: false,
      appState: { fileId: node.id, fileName: node.name },
    });
    return;
  }
  openAsText(openWindow, node);
}

/** Opens a file in the text editor, also one that has an app of its own. */
export function openAsText(openWindow: (w: Omit<WindowInstance, 'zIndex'>) => void, node: NodeRef): void {
  const at = (n: number) => Math.round(Math.random() * 50 + n);
  openWindow({
    instanceId: `text-editor-${node.id}`,
    appId: 'text-editor',
    title: node.name,
    x: at(50), y: at(50), width: 900, height: 650,
    isMinimized: false, isMaximized: false,
    appState: { fileId: node.id, fileName: node.name },
  });
}
