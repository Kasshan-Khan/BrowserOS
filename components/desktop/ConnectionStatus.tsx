'use client';

import { useEffect, useState } from 'react';
import { useConnectionStore } from '@/store/connection.store';

// Wait before showing, so a quick blip that recovers on its own goes unnoticed
const SHOW_AFTER_MS = 2000;

export function ConnectionStatus() {
  const status = useConnectionStore((s) => s.status);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (status !== 'reconnecting') {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [status]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[10000] flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md"
    >
      <span className="h-3.5 w-3.5 rounded-full border-2 border-amber-200/30 border-t-amber-200 animate-spin" aria-hidden="true" />
      Reconnecting… messages and live updates are paused
    </div>
  );
}
