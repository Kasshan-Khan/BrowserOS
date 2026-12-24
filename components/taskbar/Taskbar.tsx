'use client';

import { memo, useCallback, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useDesktopStore } from '@/store/desktop.store';
import { topWindow, useWindowStore } from '@/store/window.store';
import { appRegistry } from '@/registry/app-registry';
import { openApp, preloadApp } from '@/lib/client/open-app';
import { Clock } from './Clock';
import { SystemTray } from './SystemTray';
import { NotificationCentre } from './NotificationCentre';
import { Launcher } from './Launcher';
import { GuestBadge } from '@/components/guest/GuestBadge';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useNotificationStore } from '@/store/notifications.store';

function handleAppClick(appId: string) {
  const { windows, focusWindow, minimizeWindow } = useWindowStore.getState();
  const appWindows = windows.filter((w) => w.appId === appId);
  const last = appWindows[appWindows.length - 1];
  if (!last) openApp(appId);
  // The only window, and in front already: out of the way
  else if (appWindows.length === 1 && !last.isMinimized && topWindow(windows) === last) minimizeWindow(last.instanceId);
  else focusWindow(last.instanceId);
}

export function Taskbar() {
  const taskbarApps = useDesktopStore((s) => s.taskbarApps);
  // Only what is shown here, so that moving a window does not render the taskbar
  const running = useWindowStore(useShallow((s) => [...new Set(s.windows.map((w) => w.appId))]));
  const visible = useWindowStore(useShallow((s) => [...new Set(s.windows.filter((w) => !w.isMinimized).map((w) => w.appId))]));
  const isMobile = useIsMobile();
  const unread = useNotificationStore((s) => Object.values(s.unread).reduce((sum, n) => sum + n, 0));
  const [launcher, setLauncher] = useState(false);
  const closeLauncher = useCallback(() => setLauncher(false), []);

  return (
    <div className="taskbar" role="toolbar" aria-label="Taskbar">
      {isMobile && (
        <TaskbarButton
          icon="🏠"
          label="Home screen"
          isActive={visible.length === 0}
          onClick={() => useWindowStore.getState().minimizeAll()}
        />
      )}
      {/* App launcher button */}
      <TaskbarButton
        icon="🚀"
        label="Launcher"
        isActive={launcher}
        onClick={() => setLauncher((open) => !open)}
      />
      {launcher && <Launcher onClose={closeLauncher} />}

      <div style={{ width: 1, height: 24, background: 'rgba(255,255,255,0.1)', margin: '0 4px' }} />

      {/* On phones the apps scroll sideways, so that the tray always stays in reach */}
      <div className={isMobile ? 'flex-1 min-w-0 flex items-center gap-1 overflow-x-auto taskbar-apps' : 'contents'}>
      {/* Pinned apps, then the others that are running */}
      {[...taskbarApps, ...running.filter((id) => !taskbarApps.includes(id))].map((appId) => {
        const app = appRegistry.get(appId);
        return app && (
          <TaskbarButton
            key={appId}
            icon={app.icon}
            label={app.name}
            isActive={visible.includes(appId)}
            hasWindows={running.includes(appId)}
            appId={appId}
            badge={appId === 'messenger' ? unread : 0}
            onClick={handleAppClick}
          />
        );
      })}

      </div>
      {!isMobile && <div className="flex-1" />}

      <GuestBadge />

      <NotificationCentre />

      {/* System tray */}
      <SystemTray />

      {/* Clock */}
      {!isMobile && <Clock />}
    </div>
  );
}

interface TaskbarButtonProps {
  icon: string;
  label: string;
  isActive: boolean;
  hasWindows?: boolean;
  /** How many new things are in the app */
  badge?: number;
  /** Passed to onClick */
  appId?: string;
  onClick: (appId: string) => void;
}

const TaskbarButton = memo(function TaskbarButton({ icon, label, isActive, hasWindows, badge = 0, appId = '', onClick }: TaskbarButtonProps) {
  return (
    <div className="relative group" title={label}>
      <button
        onClick={() => onClick(appId)}
        onPointerEnter={() => { if (appId) preloadApp(appId); }}
        className="relative w-10 h-10 rounded-lg flex items-center justify-center text-xl transition-all hover:bg-white/10 active:bg-white/20"
        style={{
          background: isActive ? 'rgba(137,180,250,0.15)' : 'transparent',
        }}
        aria-label={label}
      >
        {icon}
        {badge > 0 && (
          <span
            className="absolute top-0 right-0 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center"
            style={{ background: '#89b4fa', color: '#11111b' }}
          >
            {badge > 99 ? '99+' : badge}
          </span>
        )}
        {/* Active indicator dot */}
        {hasWindows && (
          <span
            className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full"
            style={{ background: isActive ? '#89b4fa' : '#6c7086' }}
          />
        )}
      </button>

      {/* Tooltip */}
      <div
        className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 rounded text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
        style={{ background: 'rgba(17,17,27,0.9)', color: '#cdd6f4', border: '1px solid rgba(255,255,255,0.1)' }}
      >
        {label}
      </div>
    </div>
  );
});
