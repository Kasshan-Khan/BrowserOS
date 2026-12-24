'use client';

import { useEffect, useState } from 'react';
import { openNotification } from '@/lib/client/notifications';
import { useClickOutside } from '@/hooks/useClickOutside';
import { useNotificationStore } from '@/store/notifications.store';

function ago(time: number): string {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return 'Now';
  if (minutes < 60) return `${minutes} min ago`;
  return new Date(time).toLocaleString([], { hour: '2-digit', minute: '2-digit', ...(minutes >= 720 && { day: 'numeric', month: 'short' }) });
}

/** The bell in the taskbar, with what happened: messages, requests, shared files, comments. */
export function NotificationCentre() {
  const items = useNotificationStore((s) => s.items);
  const unseen = items.filter((i) => !i.seen).length;
  const [open, setOpen] = useState(false);
  const area = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  // Outside the browser: only after the user asked for it
  const [canAsk, setCanAsk] = useState(false);

  useEffect(() => {
    if (!open) return;
    useNotificationStore.getState().markSeen();
    setCanAsk('Notification' in window && window.Notification.permission === 'default');
  }, [open, items]);

  // Also visible when another tab is in front
  useEffect(() => {
    document.title = unseen > 0 ? `(${unseen}) BrowserOS` : 'BrowserOS';
  }, [unseen]);

  return (
    <div ref={area}>
      <button
        onClick={() => setOpen(!open)}
        aria-label={unseen > 0 ? `Notifications, ${unseen} new` : 'Notifications'}
        aria-expanded={open}
        title="Notifications"
        className="relative w-9 h-9 rounded-lg flex items-center justify-center text-base hover:bg-white/10 transition-colors"
      >
        🔔
        {unseen > 0 && (
          <span
            className="absolute top-0.5 right-0.5 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center"
            style={{ background: '#f38ba8', color: '#11111b' }}
          >
            {unseen > 9 ? '9+' : unseen}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="fixed right-2 z-[9996] flex flex-col rounded-2xl p-3 gap-2"
          style={{
            bottom: 'calc(var(--taskbar-height) + 8px)',
            width: 'min(340px, calc(100vw - 16px))',
            maxHeight: 'min(480px, calc(100dvh - 80px))',
            background: 'rgba(17,17,27,0.97)',
            border: '1px solid rgba(255,255,255,0.12)',
            boxShadow: '0 30px 80px rgba(0,0,0,0.7)',
            color: '#cdd6f4',
          }}
        >
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold">Notifications</h2>
            {items.length > 0 && (
              <button onClick={() => useNotificationStore.getState().clear()} className="text-xs px-2 py-1 rounded hover:bg-white/10" style={{ color: '#89b4fa' }}>
                Clear all
              </button>
            )}
          </div>
          <div className="overflow-y-auto min-h-0">
            {items.length === 0 && <p className="py-8 text-center text-sm" style={{ color: '#a6adc8' }}>Nothing new</p>}
            {items.map((item) => (
              <button
                key={item.id}
                onClick={() => { openNotification(item); setOpen(false); }}
                className="w-full text-left flex items-start gap-3 px-2 py-2 rounded-lg hover:bg-white/10 transition-colors"
              >
                <span className="text-lg leading-6">{item.icon}</span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm break-words">{item.text}</span>
                  <span className="block text-xs" style={{ color: '#a6adc8' }}>{ago(item.at)}</span>
                </span>
              </button>
            ))}
          </div>
          {canAsk && (
            <button
              onClick={() => void window.Notification.requestPermission().then(() => setCanAsk(false))}
              className="text-xs px-2 py-2 rounded-lg hover:bg-white/10 text-left"
              style={{ color: '#89b4fa', border: '1px solid rgba(255,255,255,0.08)' }}
            >
              Also show them when BrowserOS is in the background
            </button>
          )}
        </div>
      )}
    </div>
  );
}
