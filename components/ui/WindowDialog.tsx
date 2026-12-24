'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/** A dialog inside an app window (the window must be position: relative). Escape or a click outside closes it. */
export function WindowDialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Unless a field in it has the focus already (autoFocus)
  useEffect(() => { if (!ref.current?.contains(document.activeElement)) ref.current?.focus(); }, []);

  return (
    <div
      className="absolute inset-0 z-40 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.5)' }}
      onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`w-full ${wide ? 'max-w-3xl' : 'max-w-sm'} max-h-full overflow-auto rounded-xl p-4 outline-none text-sm`}
        style={{ background: '#181825', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 20px 60px rgba(0,0,0,0.6)', color: '#cdd6f4' }}
      >
        <h2 id={titleId} className="font-semibold text-base mb-3 break-words">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Asks before something that cannot be undone. */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose }: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <WindowDialog title={title} onClose={onClose}>
      <p className="mb-4 leading-relaxed" style={{ color: '#a6adc8' }}>{message}</p>
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className="px-3 py-1.5 rounded-lg hover:bg-white/10">Cancel</button>
        <button
          onClick={() => { onClose(); onConfirm(); }}
          className="px-3 py-1.5 rounded-lg font-medium"
          style={{ background: '#f38ba8', color: '#11111b' }}
        >
          {confirmLabel}
        </button>
      </div>
    </WindowDialog>
  );
}
