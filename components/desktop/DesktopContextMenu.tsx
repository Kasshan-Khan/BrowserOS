'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useDesktopStore } from '@/store/desktop.store';
import { appRegistry } from '@/registry/app-registry';
import { downloadNodes } from '@/lib/client/clipboard';
import { deleteNodes } from '@/lib/client/fs';
import { openApp } from '@/lib/client/open-app';
import { TASKBAR_HEIGHT } from '@/store/window.store';

export function DesktopContextMenu() {
  const contextMenu = useDesktopStore((s) => s.contextMenu);
  const { hideContextMenu, setWallpaper } = useDesktopStore.getState();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!contextMenu.visible) return;

    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        hideContextMenu();
      }
    }

    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') hideContextMenu();
    }

    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [contextMenu.visible, hideContextMenu]);

  // All of the menu is on the screen, above the taskbar
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    menu.style.left = `${Math.max(8, Math.min(contextMenu.x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(contextMenu.y, window.innerHeight - TASKBAR_HEIGHT - menu.offsetHeight - 8))}px`;
  }, [contextMenu]);

  if (!contextMenu.visible) return null;

  function open(appId: string) {
    openApp(appId);
    hideContextMenu();
  }

  const { file, open: openFile } = contextMenu;
  const act = (action: () => void) => () => { hideContextMenu(); action(); };

  return (
    <div
      ref={ref}
      className="fixed z-[9998] py-1 rounded-xl text-sm overflow-hidden"
      style={{
        width: 220,
        maxHeight: 'calc(100dvh - 64px)',
        overflowY: 'auto',
        background: 'rgba(17,17,27,0.92)',
        backdropFilter: 'blur(20px)',
        border: '1px solid rgba(255,255,255,0.1)',
        boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
        color: '#cdd6f4',
      }}
    >
      {contextMenu.target === 'desktop' && (
        <>
          <MenuSection label="Open" />
          <MenuItem icon="📁" label="File Explorer" onClick={() => open('file-explorer')} />
          <MenuItem icon="🖥️" label="Terminal" onClick={() => open('terminal')} />
          <MenuItem icon="📝" label="Text Editor" onClick={() => open('text-editor')} />
          <MenuDivider />
          <MenuSection label="Wallpaper" />
          <MenuItem icon="🌙" label="Midnight" onClick={() => { setWallpaper('default-gradient'); hideContextMenu(); }} />
          <MenuItem icon="🌿" label="Aurora" onClick={() => { setWallpaper('aurora'); hideContextMenu(); }} />
          <MenuItem icon="🌅" label="Sunset" onClick={() => { setWallpaper('sunset'); hideContextMenu(); }} />
          <MenuItem icon="🌊" label="Ocean" onClick={() => { setWallpaper('ocean'); hideContextMenu(); }} />
          <MenuDivider />
          <MenuItem icon="⚙️" label="Settings" onClick={() => open('settings')} />
          <MenuDivider />
          <MenuItem icon="🔄" label="Reset Layout" onClick={() => { useDesktopStore.getState().setIcons([]); hideContextMenu(); }} />
        </>
      )}

      {contextMenu.target === 'file' && file && openFile && (
        <>
          <MenuItem icon={file.type === 'DIRECTORY' ? '📂' : '📄'} label="Open" onClick={act(openFile)} />
          <MenuItem icon="⬇️" label="Download" onClick={act(() => void downloadNodes([file]))} />
          <MenuDivider />
          <MenuItem icon="🗑️" label="Delete" danger onClick={act(() => void deleteNodes([file]))} />
        </>
      )}

      {contextMenu.target === 'icon' && contextMenu.targetId && (
        <>
          {(() => {
            const app = appRegistry.get(contextMenu.targetId);
            return app ? (
              <>
                <MenuItem icon={app.icon} label={`Open ${app.name}`} onClick={() => open(app.id)} />
                <MenuDivider />
                <MenuItem icon="ℹ️" label="App info" onClick={act(() => useDesktopStore.getState().showAppInfo(app.id))} />
              </>
            ) : null;
          })()}
        </>
      )}
    </div>
  );
}

function MenuSection({ label }: { label: string }) {
  return (
    <div className="px-3 py-1 text-xs font-semibold uppercase tracking-wider" style={{ color: '#6c7086' }}>
      {label}
    </div>
  );
}

function MenuDivider() {
  return <div className="my-1 mx-2" style={{ height: 1, background: 'rgba(255,255,255,0.08)' }} />;
}

function MenuItem({ icon, label, onClick, danger }: { icon: string; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left px-3 py-2 flex items-center gap-2.5 rounded-lg mx-1 transition-colors hover:bg-white/10"
      style={{ color: danger ? '#f38ba8' : '#cdd6f4', width: 'calc(100% - 8px)' }}
    >
      <span className="text-base">{icon}</span>
      <span>{label}</span>
    </button>
  );
}
