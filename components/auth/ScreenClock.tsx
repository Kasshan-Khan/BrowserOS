'use client';

import { useEffect, useState } from 'react';

/** The time and date, large, as on a locked computer. */
export function ScreenClock() {
  // Empty until the page runs: the server does not know the visitor's time zone
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000));
    };
    tick();
    return () => clearTimeout(timer);
  }, []);

  if (!now) return null;
  return (
    <time className="auth-clock" dateTime={now.toISOString()}>
      <span>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[ap]m$/i, '')}</span>
      {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
    </time>
  );
}
