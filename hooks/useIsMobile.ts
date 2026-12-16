'use client';

import { useSyncExternalStore } from 'react';

// Phones (and narrow windows): apps open full screen and the desktop becomes
// a home screen. Matches the md breakpoint.
const QUERY = '(max-width: 767px)';

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false, // server render: desktop layout
  );
}
