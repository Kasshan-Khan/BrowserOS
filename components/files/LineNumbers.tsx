import { memo, useMemo, type RefObject, type UIEvent } from 'react';

export function countLines(text: string): number {
  let lines = 1;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++;
  return lines;
}

/** Keeps the numbers next to their lines: for the text's onScroll. */
export const moveNumbers = (numbers: RefObject<HTMLPreElement | null>) => (e: UIEvent<HTMLElement>) => {
  if (numbers.current) numbers.current.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
};

/** Line numbers for a text that does not wrap. One element, however many lines there are. */
export const LineNumbers = memo(function LineNumbers({ count, numbers, className = '' }: { count: number; numbers: RefObject<HTMLPreElement | null>; className?: string }) {
  const text = useMemo(() => Array.from({ length: count }, (_, i) => i + 1).join('\n'), [count]);
  return (
    <div className={`flex-shrink-0 overflow-hidden ${className}`} style={{ background: 'rgba(0,0,0,0.15)', color: '#7f849c', minWidth: 40 }} aria-hidden>
      <pre ref={numbers} data-line-numbers className="py-3 px-2 text-right text-xs leading-6 select-none">{text}</pre>
    </div>
  );
});
