'use client';

import { useState, useEffect } from 'react';
import { openApp, preloadApp } from '@/lib/client/open-app';

export function Clock() {
  // Set in the browser: the server's time zone and minute can differ
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <button
      onClick={() => openApp('calendar')}
      onPointerEnter={() => preloadApp('calendar')}
      aria-label="Open the calendar"
      className="flex flex-col items-end justify-center px-3 py-1 rounded-lg select-none hover:bg-white/10 transition-colors"
      style={{ color: '#cdd6f4', minWidth: 72 }}
    >
      <span className="text-sm font-medium tabular-nums">
        {now?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
      </span>
      <span className="text-xs" style={{ color: '#6c7086' }}>
        {now?.toLocaleDateString([], { month: 'short', day: 'numeric' })}
      </span>
    </button>
  );
}
