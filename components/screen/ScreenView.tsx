'use client';

import { memo, useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type RefObject } from 'react';
import type { Line, Screen, Segment } from '@/lib/run/screen';

// Shows what a program printed, with a line to type in at the end.
// Used by the Terminal and the Code app.

const KIND_COLORS: Record<Segment['kind'], string> = { out: '#cdd6f4', err: '#f38ba8', in: '#a6e3a1', info: '#7f849c' };

const LineView = memo(function LineView({ line }: { line: Line }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (line.image) return <img src={line.image} alt="Plot made by the program" className="my-1 max-w-full rounded bg-white" />;
  return (
    <div className="whitespace-pre-wrap break-words min-h-[1.45em]">
      {line.segments.map((s, i) => (
        <span key={i} style={{ color: s.color ?? KIND_COLORS[s.kind], fontWeight: s.bold ? 700 : undefined }}>{s.text}</span>
      ))}
    </div>
  );
});

export interface ScreenInput {
  /** Shown before the input, like the folder in the Terminal */
  prompt?: string;
  value: string;
  label: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}

export function ScreenView({ screen, input, inputRef, label }: {
  screen: Screen;
  input: ScreenInput | null;
  inputRef: RefObject<HTMLInputElement | null>;
  label: string;
}) {
  const lines = useSyncExternalStore(screen.subscribe, screen.getLines, screen.getLines);
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // stays at the end, unless the user scrolled up

  useEffect(() => {
    if (pinned.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, input?.prompt]);

  const last = lines[lines.length - 1];
  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
      }}
      onMouseUp={() => { if (!window.getSelection()?.toString()) inputRef.current?.focus({ preventScroll: true }); }}
      className="flex-1 min-h-0 overflow-auto p-3 font-mono text-[13px] leading-[1.45]"
      style={{ background: '#11111b', color: '#cdd6f4', userSelect: 'text' }}
    >
      <div role="log" aria-label={label}>
        {lines.slice(0, -1).map((line) => <LineView key={line.id} line={line} />)}
        {!input && last.segments.length > 0 && <LineView line={last} />}
      </div>
      {input && (
        <form
          className="flex flex-wrap"
          onSubmit={(e) => { e.preventDefault(); pinned.current = true; input.onSubmit(); }}
        >
          <span className="whitespace-pre-wrap break-words">
            {input.prompt
              ? <span style={{ color: KIND_COLORS.in }}>{input.prompt}</span>
              : last.segments.map((s, i) => <span key={i} style={{ color: s.color ?? KIND_COLORS[s.kind] }}>{s.text}</span>)}
          </span>
          <input
            ref={inputRef}
            autoFocus
            value={input.value}
            aria-label={input.label}
            onChange={(e) => input.onChange(e.target.value)}
            onKeyDown={input.onKeyDown}
            className="flex-1 min-w-[8ch] bg-transparent outline-none"
            style={{ color: '#cdd6f4', caretColor: '#89b4fa' }}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
          />
        </form>
      )}
    </div>
  );
}
