'use client';

import { WindowDialog } from '@/components/ui/WindowDialog';
import { appRegistry } from '@/registry/app-registry';
import { openApp } from '@/lib/client/open-app';
import { useDesktopStore } from '@/store/desktop.store';
import { useWindowStore } from '@/store/window.store';

const button = 'px-3 py-1.5 rounded-lg';

/** What an app is, from the menu of its icon. */
export function AppInfo() {
  const appId = useDesktopStore((s) => s.infoAppId);
  const pinned = useDesktopStore((s) => !!appId && s.taskbarApps.includes(appId));
  const windows = useWindowStore((s) => s.windows.filter((w) => w.appId === appId).length);
  const app = appId ? appRegistry.get(appId) : undefined;
  if (!app) return null;

  const { showAppInfo, addToTaskbar, removeFromTaskbar } = useDesktopStore.getState();
  const close = () => showAppInfo(null);
  const facts = [
    ['Open windows', windows === 0 ? 'None' : String(windows)],
    ['Several windows', app.allowMultiple ? 'Yes' : 'No, one at a time'],
    ['On the taskbar', pinned ? 'Always' : 'While it is open'],
  ];

  return (
    <div className="fixed inset-0 z-[9998]" onContextMenu={(e) => e.stopPropagation()}>
      <WindowDialog title={app.name} onClose={close}>
        <div className="flex items-start gap-3 mb-4">
          <span className="text-4xl leading-none" aria-hidden="true">{app.icon}</span>
          <p className="leading-relaxed" style={{ color: '#a6adc8' }}>{app.description}</p>
        </div>
        <dl className="mb-4 space-y-1.5">
          {facts.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-4">
              <dt style={{ color: '#a6adc8' }}>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap justify-end gap-2">
          <button className={`${button} hover:bg-white/10`} onClick={close}>Close</button>
          <button className={`${button} bg-white/10 hover:bg-white/15`} onClick={() => (pinned ? removeFromTaskbar(app.id) : addToTaskbar(app.id))}>
            {pinned ? 'Remove from taskbar' : 'Keep on taskbar'}
          </button>
          <button className={`${button} font-medium`} style={{ background: '#89b4fa', color: '#11111b' }} onClick={() => { close(); openApp(app.id); }}>Open</button>
        </div>
      </WindowDialog>
    </div>
  );
}
