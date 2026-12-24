'use client';

import { useEffect, useState } from 'react';

// Only listens for the shortcut. The search itself is loaded when it is first
// used, or shortly after the desktop is there.

type Panel = typeof import('./SearchPanel').SearchPanel;
export const loadSearch = () => import('./SearchPanel');

export function GlobalSearch() {
  const [isOpen, setIsOpen] = useState(false);
  const [Panel, setPanel] = useState<Panel | null>(null);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // The open search closes itself, and gives the focus back
      if ((e.metaKey || e.ctrlKey) && e.key === ' ' && !e.defaultPrevented) {
        e.preventDefault();
        setIsOpen((open) => !open);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!isOpen || Panel) return;
    loadSearch().then((m) => setPanel(() => m.SearchPanel)).catch(() => setIsOpen(false)); // offline
  }, [isOpen, Panel]);

  return isOpen && Panel ? <Panel onClose={() => setIsOpen(false)} /> : null;
}
