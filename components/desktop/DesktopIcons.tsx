'use client';

import { useCallback, useRef } from 'react';
import type { DesktopFolderData } from '@/types/desktop';
import { useDesktopStore, type DesktopIcon } from '@/store/desktop.store';
import { useWindowStore } from '@/store/window.store';
import { appRegistry } from '@/registry/app-registry';
import { openApp, preloadApp } from '@/lib/client/open-app';
import { DesktopFiles, useDesktopFolder, desktopDropProps } from './DesktopFiles';
import { useIsMobile } from '@/hooks/useIsMobile';

export function DesktopIcons({ initial }: { initial: DesktopFolderData | null }) {
  const icons = useDesktopStore((s) => s.icons);
  const { moveIcon, showContextMenu, hideContextMenu } = useDesktopStore.getState();
  const desktopFolder = useDesktopFolder(initial);
  const isMobile = useIsMobile();

  // Without saved positions the icons fill columns from the left (in CSS, so
  // the server can already send them with the page)
  const inColumns = icons.length === 0;
  const displayIcons: DesktopIcon[] = inColumns ? appRegistry.getAll().map((app) => ({ appId: app.id, x: 0, y: 0 })) : icons;

  const handleDoubleClick = useCallback(
    (appId: string) => {
      openApp(appId);
      hideContextMenu();
    },
    [hideContextMenu]
  );

  // Phones: a tap brings back the app's window if it has one
  const handleTap = useCallback(
    (appId: string) => {
      const existing = useWindowStore.getState().windows
        .filter((w) => w.appId === appId)
        .sort((a, b) => b.zIndex - a.zIndex)[0];
      if (existing) useWindowStore.getState().focusWindow(existing.instanceId);
      else handleDoubleClick(appId);
    },
    [handleDoubleClick]
  );

  const handleIconContextMenu = useCallback(
    (e: React.MouseEvent, appId: string) => {
      e.preventDefault();
      e.stopPropagation();
      showContextMenu({ x: e.clientX, y: e.clientY, target: 'icon', targetId: appId });
    },
    [showContextMenu]
  );

  if (isMobile) {
    // Home screen: apps, then the Desktop folder's files, in a scrolling grid
    return (
      <div className="absolute inset-0 overflow-y-auto px-3 pt-6 pb-4" style={{ bottom: 48 }} role="region" aria-label="Home screen">
        <div className="grid gap-y-5 gap-x-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))' }}>
          {displayIcons.map((icon) => {
            const app = appRegistry.get(icon.appId);
            if (!app) return null;
            return (
              <button
                key={icon.appId}
                onClick={() => handleTap(icon.appId)}
                className="flex flex-col items-center gap-1.5 active:scale-95 transition-transform"
              >
                <span
                  className="w-14 h-14 rounded-2xl flex items-center justify-center text-3xl"
                  style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.12)' }}
                >
                  {app.icon}
                </span>
                <span className="text-xs text-center leading-tight" style={{ color: '#cdd6f4', textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}>
                  {app.name}
                </span>
              </button>
            );
          })}
          <DesktopFiles {...desktopFolder} layout="grid" />
        </div>
      </div>
    );
  }

  return (
    // Hidden on narrow screens until the phone layout takes over
    <div className="absolute inset-0 hidden md:block" style={{ bottom: 48 }} {...desktopDropProps(desktopFolder.folder?.folder.id)}>
      <div className={inColumns ? 'desktop-icon-columns' : 'contents'}>
      {displayIcons.map((icon) => {
        const app = appRegistry.get(icon.appId);
        if (!app) return null;

        return (
          <DesktopIconItem
            key={icon.appId}
            icon={icon}
            app={app}
            placed={!inColumns}
            onDoubleClick={() => handleDoubleClick(icon.appId)}
            onContextMenu={(e) => handleIconContextMenu(e, icon.appId)}
            onMove={(x, y) => moveIcon(icon.appId, x, y)}
          />
        );
      })}
      </div>
      <DesktopFiles {...desktopFolder} />
    </div>
  );
}

interface DesktopIconItemProps {
  icon: DesktopIcon;
  app: ReturnType<typeof appRegistry.get> & {};
  /** At its own position, not in the columns */
  placed: boolean;
  onDoubleClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onMove: (x: number, y: number) => void;
}

function DesktopIconItem({ icon, app, placed, onDoubleClick, onContextMenu, onMove }: DesktopIconItemProps) {
  const dragOffset = useRef({ x: 0, y: 0 });

  function handleMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) return;
    e.preventDefault();

    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    dragOffset.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };

    let hasMoved = false;

    function handleMouseMove(e: MouseEvent) {
      hasMoved = true;
      onMove(
        e.clientX - dragOffset.current.x,
        e.clientY - dragOffset.current.y
      );
    }

    function handleMouseUp() {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    }

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }

  return (
    <div
      className={`${placed ? 'absolute ' : ''}flex flex-col items-center gap-1 cursor-default select-none`}
      style={{ width: 72, ...(placed && { left: icon.x, top: icon.y }) }}
      onPointerEnter={() => preloadApp(icon.appId)}
      onMouseDown={handleMouseDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <div
        className="w-14 h-14 rounded-xl flex items-center justify-center text-3xl transition-transform hover:scale-105 active:scale-95"
        style={{
          background: 'rgba(255,255,255,0.08)',
          border: '1px solid rgba(255,255,255,0.12)',
        }}
      >
        {app.icon}
      </div>
      <span
        className="text-xs text-center leading-tight px-1 rounded"
        style={{
          color: '#cdd6f4',
          textShadow: '0 1px 3px rgba(0,0,0,0.8)',
          maxWidth: 72,
          wordBreak: 'break-word',
        }}
      >
        {app.name}
      </span>
    </div>
  );
}
