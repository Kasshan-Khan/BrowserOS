import { useEffect, useRef } from 'react';

/** Calls back on a click outside the element (and on Escape) while it is active. */
export function useClickOutside<T extends HTMLElement>(active: boolean, onOutside: () => void) {
  const ref = useRef<T>(null);
  const callback = useRef(onOutside);
  callback.current = onOutside;

  useEffect(() => {
    if (!active) return;
    const pointer = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) callback.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') callback.current(); };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('keydown', key);
    };
  }, [active]);

  return ref;
}
