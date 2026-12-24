'use client';

import { useEffect, useState } from 'react';
import { useDesktopStore } from '@/store/desktop.store';
import { useWindowStore } from '@/store/window.store';
import { DesktopIcons } from './DesktopIcons';
import { AppInfo } from './AppInfo';
import { DesktopContextMenu } from './DesktopContextMenu';
import { Taskbar } from '../taskbar/Taskbar';
import { ConnectionStatus } from './ConnectionStatus';
import { WindowManager } from '../window/WindowManager';
import { WindowSwitcher } from '../window/WindowSwitcher';
import { GlobalSearch, loadSearch } from '../search/GlobalSearch';
import { applyLayout, applyWindows, startDesktopSync } from '@/lib/client/desktop-sync';
import { openApp, preloadApp } from '@/lib/client/open-app';
import { useSocket } from '@/hooks/useSocket';
import { usePresence, usePresenceStore } from '@/hooks/usePresence';
import { WebRTCProvider } from '@/hooks/useWebRTC';
import { ToastContainer } from '@/components/ui/Toast';
import { pictureUrl } from '@/lib/client/wallpaper';
import { useNotificationStore } from '@/store/notifications.store';
import type { DesktopBoot } from '@/types/desktop';

// Ctrl/Cmd + key
const SHORTCUTS: Record<string, string> = { e: 'file-explorer', t: 'terminal', ',': 'settings' };

export function Desktop({ boot }: { boot: DesktopBoot | null }) {
  const wallpaper = useDesktopStore((s) => s.wallpaper);
  const picture = pictureUrl(wallpaper);

  // What the page was sent with, before the first render in the browser
  useState(() => {
    if (typeof window === 'undefined' || !boot) return;
    applyLayout(boot.layout);
    applyWindows(boot.windows);
    usePresenceStore.getState().setInitialOnline(boot.onlineFriends);
    useNotificationStore.getState().catchUp(boot.waiting);
  });

  // Saves layout and windows when they change
  useEffect(startDesktopSync, []);

  // Reminders are not needed for the desktop to show up: they come once it is quiet
  const calendarId = boot?.calendarId ?? null;
  useEffect(() => {
    let stop: (() => void) | undefined;
    let closed = false;
    const timer = setTimeout(() => {
      void loadSearch().catch(() => {});
      import('@/lib/client/calendar').then((m) => { if (!closed) stop = m.startReminders(calendarId); }).catch(() => {});
    }, 3000);
    return () => { closed = true; clearTimeout(timer); stop?.(); };
  }, [calendarId]);

  // Realtime multi-device sync via Socket.IO
  useSocket();

  // Realtime presence tracking (online/offline status)
  usePresence();

  // The apps in the taskbar are likely to be opened: fetch them once it is quiet
  useEffect(() => {
    const timer = setTimeout(() => useDesktopStore.getState().taskbarApps.forEach(preloadApp), 3000);
    return () => clearTimeout(timer);
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const { windows, minimizeAll, minimizeWindow, snapWindow, unsnapWindow } = useWindowStore.getState();
      if (e.altKey) {
        // Ctrl+Alt: move the window in front, or show the desktop
        const top = windows.filter((w) => !w.isMinimized).sort((a, b) => b.zIndex - a.zIndex)[0];
        if (e.code === 'KeyD') minimizeAll();
        else if (!top) return;
        else if (e.key === 'ArrowLeft') snapWindow(top.instanceId, 'left');
        else if (e.key === 'ArrowRight') snapWindow(top.instanceId, 'right');
        else if (e.key === 'ArrowUp') snapWindow(top.instanceId, 'max');
        else if (e.key === 'ArrowDown') {
          if (top.isMaximized || top.unsnapped) unsnapWindow(top.instanceId);
          else minimizeWindow(top.instanceId);
        } else return;
        e.preventDefault();
        return;
      }
      const appId = SHORTCUTS[e.key.toLowerCase()];
      if (!appId || e.shiftKey) return;
      e.preventDefault();
      openApp(appId);
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <WebRTCProvider>
      <div
        className={`desktop-root wallpaper-${picture ? 'default-gradient' : wallpaper}`}
        style={picture ? { backgroundImage: `url("${picture}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          useDesktopStore.getState().showContextMenu({ x: e.clientX, y: e.clientY, target: 'desktop' });
        }}
        onClick={() => useDesktopStore.getState().hideContextMenu()}
        role="main"
        aria-label="Desktop"
      >
        {/* Desktop icons */}
        <DesktopIcons initial={boot?.desktop ?? null} />

        {/* Open windows */}
        <WindowManager />

        {/* Alt+` */}
        <WindowSwitcher />

        {/* Right-click context menu */}
        <DesktopContextMenu />
        <AppInfo />

        {/* Global search overlay (Ctrl/Cmd+Space) */}
        <GlobalSearch />

        {/* System taskbar */}
        <Taskbar />

        {/* Shown while the real-time connection is down */}
        <ConnectionStatus />

        {/* Toast notifications */}
        <ToastContainer />
      </div>
    </WebRTCProvider>
  );
}
