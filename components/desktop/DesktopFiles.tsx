'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDesktopStore } from '@/store/desktop.store';
import { useWindowStore } from '@/store/window.store';
import type { DesktopFolderData } from '@/types/desktop';
import {
  type NodeRef, type Crumb,
  deleteNodes, ensureHomeFolder, listFolder, onFsChanged,
  startNodeDrag, isNodeDrag, isUploadDrag, handleDrop, openNode, nodeIcon,
} from '@/lib/client/fs';

/** The files in /home/Desktop, kept up to date. */
export function useDesktopFolder(initial: DesktopFolderData | null) {
  const [folder, setFolder] = useState<{ home: NodeRef; folder: NodeRef } | null>(initial);
  const [files, setFiles] = useState<NodeRef[]>(initial?.files ?? []);

  // Only the newest load may set the files: an older, slower response could
  // otherwise bring back a file that was just moved away
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const found = folder ?? (await ensureHomeFolder('Desktop'));
      if (!found) return;
      if (!folder) setFolder(found);
      const nodes = await listFolder(found.folder.id);
      if (seq !== loadSeq.current) return;
      if (nodes) setFiles(nodes);
      // Desktop folder itself was deleted or moved: look it up again next time
      else setFolder(null);
    } catch {
      /* offline: keep what is shown */
    }
  }, [folder]);

  useEffect(() => {
    if (!folder) load(); // not sent with the page, or gone
    return onFsChanged(load);
  }, [load, folder]);

  return { folder, files };
}

export function DesktopFiles({ folder, files, layout = 'columns' }: ReturnType<typeof useDesktopFolder> & { layout?: 'columns' | 'grid' }) {
  const openWindow = useWindowStore((s) => s.openWindow);
  const [selected, setSelected] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  if (!folder || files.length === 0) return null;

  const crumbs = (node: NodeRef): Crumb[] => [
    { id: null, name: 'Home' },
    { id: folder.home.id, name: folder.home.name },
    { id: folder.folder.id, name: folder.folder.name },
    { id: node.id, name: node.name },
  ];

  const showMenu = (e: React.MouseEvent, node: NodeRef) => {
    e.preventDefault();
    e.stopPropagation(); // not the menu of the desktop
    setSelected(node.id);
    useDesktopStore.getState().showContextMenu({ x: e.clientX, y: e.clientY, target: 'file', file: node, open: () => openNode(openWindow, node, crumbs(node)) });
  };

  const sorted = [...files].sort((a, b) =>
    a.type !== b.type ? (a.type === 'DIRECTORY' ? -1 : 1) : a.name.localeCompare(b.name));

  if (layout === 'grid') {
    // Phone home screen: one tap opens, no dragging
    return (
      <>
        {sorted.map((node) => (
          <button
            key={node.id}
            onClick={() => openNode(openWindow, node, crumbs(node))}
            onContextMenu={(e) => showMenu(e, node)} // pressing long, on a phone
            className="flex flex-col items-center gap-1.5 active:scale-95 transition-transform"
          >
            <span className="w-14 h-14 flex items-center justify-center text-4xl">{nodeIcon(node)}</span>
            <span className="text-xs text-center leading-tight break-all" style={{ color: '#cdd6f4', textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}>
              {node.name}
            </span>
          </button>
        ))}
      </>
    );
  }

  return (
    // Columns from the right edge, so they do not cover the app icons
    <div
      className="absolute top-0 right-0 flex flex-col flex-wrap-reverse content-start gap-1 p-3 pointer-events-none"
      style={{ bottom: 48, maxWidth: '60vw' }}
      role="region"
      aria-label="Desktop files"
    >
      {sorted.map((node) => (
        <div
          key={node.id}
          role="button"
          tabIndex={0}
          title={node.name}
          draggable
          onDragStart={(e) => startNodeDrag(e, node)}
          onDragOver={(e) => {
            if (node.type !== 'DIRECTORY' || !(isNodeDrag(e) || isUploadDrag(e))) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setDropTarget(node.id);
          }}
          onDragLeave={() => setDropTarget((t) => (t === node.id ? null : t))}
          onDrop={(e) => {
            if (node.type !== 'DIRECTORY') return;
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(null);
            handleDrop(e, node.id);
          }}
          onClick={(e) => { e.stopPropagation(); setSelected(node.id); }}
          onDoubleClick={() => openNode(openWindow, node, crumbs(node))}
          onContextMenu={(e) => showMenu(e, node)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') openNode(openWindow, node, crumbs(node));
            else if (e.key === 'Delete') void deleteNodes([node]);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="pointer-events-auto flex flex-col items-center gap-1 p-1 rounded-lg cursor-default select-none outline-none"
          style={{
            width: 80,
            background: dropTarget === node.id
              ? 'rgba(137,180,250,0.35)'
              : selected === node.id ? 'rgba(137,180,250,0.2)' : 'transparent',
          }}
        >
          <span className="text-4xl leading-none">{nodeIcon(node)}</span>
          <span
            className="text-xs text-center leading-tight px-1 rounded"
            style={{ color: '#cdd6f4', textShadow: '0 1px 3px rgba(0,0,0,0.8)', maxWidth: 76, wordBreak: 'break-word' }}
          >
            {node.name}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Props for the desktop surface: dropping a file there moves it into Desktop. */
export function desktopDropProps(desktopId: string | undefined) {
  return {
    onDragOver: (e: React.DragEvent) => {
      if (!desktopId || !(isNodeDrag(e) || isUploadDrag(e))) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = isUploadDrag(e) ? 'copy' : 'move';
    },
    onDrop: (e: React.DragEvent) => {
      if (!desktopId) return;
      e.preventDefault();
      handleDrop(e, desktopId);
    },
  };
}
