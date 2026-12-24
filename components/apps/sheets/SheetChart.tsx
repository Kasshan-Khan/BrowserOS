'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { formatValue } from '@/lib/sheets/formula';
import { ticks, type ChartData, type ChartKind } from '@/lib/sheets/chart';

// Checked for color blindness and contrast on this background; the order matters
const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const SURFACE = '#1e1e2e';
const TEXT = '#cdd6f4';
const SOFT = '#a6adc8';
const GRID = 'rgba(255,255,255,0.08)';
const KINDS: Array<[ChartKind, string]> = [['columns', 'Columns'], ['bars', 'Bars'], ['line', 'Line']];

const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text);

/** A bar with rounded corners at its end, square at the zero line. */
function barPath(x: number, y: number, w: number, h: number, end: 'top' | 'bottom' | 'left' | 'right'): string {
  const r = Math.min(4, w / 2, h / 2, end === 'top' || end === 'bottom' ? h : w);
  const [tl, tr, br, bl] = [end === 'top' || end === 'left', end === 'top' || end === 'right', end === 'bottom' || end === 'right', end === 'bottom' || end === 'left'].map((on) => (on ? r : 0));
  return `M${x + tl},${y}H${x + w - tr}q${tr},0 ${tr},${tr}V${y + h - br}q0,${br} ${-br},${br}H${x + bl}q${-bl},0 ${-bl},${-bl}V${y + tl}q0,${-tl} ${tl},${-tl}Z`;
}

export function SheetChart({ data, kind, range, onKind, onUseSelection, onClose }: {
  data: ChartData | null;
  kind: ChartKind;
  range: string;
  onKind: (kind: ChartKind) => void;
  /** Null when the selected cells are the ones that are shown */
  onUseSelection: (() => void) | null;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const count = data?.categories.length ?? 0;
  const at = active !== null && active < count ? active : null;

  const scale = useMemo(() => {
    if (!data) return null;
    const marks = ticks(data.series.flatMap((s) => s.values.filter((v) => v !== null)), kind !== 'line');
    const largest = Math.max(...marks.map(Math.abs));
    const compact = new Intl.NumberFormat([], { notation: 'compact', maximumFractionDigits: 2 });
    const labels = marks.map((m) => (largest >= 10_000 ? compact.format(m) : m.toLocaleString([], { maximumFractionDigits: 6 })));
    return { marks, labels, min: marks[0], max: marks[marks.length - 1] };
  }, [data, kind]);

  const names = data ? data.series.map((s) => s.name).join(', ') : '';
  const title = data ? `${names}${data.axis ? ` by ${data.axis}` : ''}` : '';
  const leftOut = data && [
    data.leftOut.rows > 0 && `the first ${count} rows`,
    data.leftOut.columns > 0 && `the first ${data.series.length} columns`,
  ].filter(Boolean).join(' and ');

  // ─── Geometry ─────────────────────────────────────────────────────────────

  const sideways = kind === 'bars';
  const many = data?.series.length ?? 1;
  const rowHeight = Math.max(26, many * 12 + 10);
  const height = sideways ? Math.max(size.height, count * rowHeight + 34) : size.height;
  const longest = data ? Math.max(...data.categories.map((c) => c.length)) : 0;
  const pad = {
    top: 10,
    right: 16,
    bottom: 24,
    left: sideways ? Math.min(140, Math.max(30, longest * 6.5 + 14)) : Math.max(...(scale?.labels ?? ['']).map((l) => l.length)) * 6.5 + 16,
  };
  const plot = { width: Math.max(0, size.width - pad.left - pad.right), height: Math.max(0, height - pad.top - pad.bottom) };
  const along = sideways ? plot.height : plot.width; // the axis with the names
  const band = count > 0 ? along / count : 0;
  const share = (v: number) => (scale ? (v - scale.min) / (scale.max - scale.min) : 0);
  const valueAt = (v: number) => (sideways ? pad.left + share(v) * plot.width : pad.top + (1 - share(v)) * plot.height);
  const middle = (i: number) => (sideways ? pad.top : pad.left) + (kind === 'line' && count > 1 ? (i / (count - 1)) * along : (i + 0.5) * band);
  const thick = Math.max(1, Math.min(24, (band * 0.75 - 2 * (many - 1)) / many));
  const every = Math.max(1, Math.ceil((Math.min(longest, 12) * 6.5 + 12) / (kind === 'line' && count > 1 ? along / (count - 1) : band || 1)));

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const position = sideways ? e.clientY - rect.top - pad.top : e.clientX - rect.left - pad.left;
    const index = kind === 'line' && count > 1 ? Math.round((position / along) * (count - 1)) : Math.floor(position / band);
    setActive(index >= 0 && index < count ? index : null);
  };

  function handleKeyDown(e: React.KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') setActive(null);
    if (!step || count === 0) return;
    e.preventDefault();
    setActive(at === null ? (step > 0 ? 0 : count - 1) : Math.max(0, Math.min(count - 1, at + step)));
  }

  const linePath = (values: Array<number | null>) => {
    let path = '';
    values.forEach((v, i) => { if (v !== null) path += `${i > 0 && values[i - 1] !== null ? 'L' : 'M'}${middle(i)},${valueAt(v)}`; });
    return path;
  };

  const ready = data && scale && plot.width > 40 && plot.height > 20;
  return (
    <section aria-label="Chart" className="flex-shrink-0 flex flex-col px-3 py-2 gap-1 text-xs" style={{ height: 'min(300px, 50%)', background: SURFACE, borderTop: '1px solid rgba(255,255,255,0.12)', color: TEXT }}>
      <div className="flex items-center gap-1 flex-wrap">
        <h3 className="font-semibold text-sm truncate mr-1 max-w-[50%]" title={title}>{title || 'Chart'}</h3>
        <span style={{ color: SOFT }}>{range}{leftOut ? `, ${leftOut}` : ''}</span>
        <div className="flex-1" />
        {onUseSelection && <button onClick={onUseSelection} className="px-2 py-1 rounded hover:bg-white/10" style={{ color: '#89b4fa' }}>Use selected cells</button>}
        {KINDS.map(([value, label]) => (
          <button key={value} onClick={() => onKind(value)} aria-pressed={kind === value} className="px-2 py-1 rounded hover:bg-white/10" style={kind === value ? { background: 'rgba(137,180,250,0.18)' } : undefined}>{label}</button>
        ))}
        <button onClick={onClose} aria-label="Close the chart" title="Close the chart" className="px-2 py-1 rounded hover:bg-white/10">✕</button>
      </div>
      {data && many > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-0.5" aria-label="Legend">
          {data.series.map((s, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <span style={{ width: kind === 'line' ? 14 : 10, height: kind === 'line' ? 2 : 10, borderRadius: 2, background: COLORS[i] }} />
              {shorten(s.name, 30)}
            </li>
          ))}
        </ul>
      )}
      <div ref={box} className="relative flex-1 min-h-0" style={{ overflowX: 'hidden', overflowY: sideways ? 'auto' : 'hidden' }}>
        {!data && <p className="h-full flex items-center justify-center" style={{ color: SOFT }}>There are no numbers in these cells. Select some, then choose “Use selected cells”.</p>}
        {ready && (
          <svg
            width={size.width}
            height={height}
            role="img"
            aria-label={`${KINDS.find(([k]) => k === kind)![1]} chart: ${title}. Arrow keys read the values.`}
            tabIndex={0}
            onPointerMove={pick}
            onPointerLeave={() => setActive(null)}
            onKeyDown={handleKeyDown}
            onBlur={() => setActive(null)}
            className="block outline-none focus-visible:ring-1 ring-blue-400 rounded"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {scale.marks.map((m, i) => (
              <g key={m}>
                {sideways
                  ? <line x1={valueAt(m)} x2={valueAt(m)} y1={pad.top} y2={pad.top + plot.height} stroke={m === 0 ? 'rgba(255,255,255,0.25)' : GRID} />
                  : <line x1={pad.left} x2={pad.left + plot.width} y1={valueAt(m)} y2={valueAt(m)} stroke={m === 0 ? 'rgba(255,255,255,0.25)' : GRID} />}
                {sideways
                  ? <text x={valueAt(m)} y={height - 8} textAnchor="middle" fontSize={11} fill={SOFT}>{scale.labels[i]}</text>
                  : <text x={pad.left - 8} y={valueAt(m) + 4} textAnchor="end" fontSize={11} fill={SOFT}>{scale.labels[i]}</text>}
              </g>
            ))}

            {at !== null && kind !== 'line' && (sideways
              ? <rect x={pad.left} y={pad.top + at * band} width={plot.width} height={band} fill="rgba(255,255,255,0.05)" />
              : <rect x={pad.left + at * band} y={pad.top} width={band} height={plot.height} fill="rgba(255,255,255,0.05)" />)}
            {at !== null && kind === 'line' && <line x1={middle(at)} x2={middle(at)} y1={pad.top} y2={pad.top + plot.height} stroke="rgba(255,255,255,0.35)" />}

            {kind !== 'line' && data.series.map((s, k) => s.values.map((v, i) => {
              if (v === null || v === 0) return null;
              const start = middle(i) - (many * thick + 2 * (many - 1)) / 2 + k * (thick + 2);
              const from = Math.min(valueAt(0), valueAt(v));
              const length = Math.max(1, Math.abs(valueAt(v) - valueAt(0)));
              return (
                <path
                  key={`${k} ${i}`}
                  d={sideways ? barPath(from, start, length, thick, v > 0 ? 'right' : 'left') : barPath(start, from, thick, length, v > 0 ? 'top' : 'bottom')}
                  fill={COLORS[k]}
                  opacity={at === null || at === i ? 1 : 0.55}
                />
              );
            }))}
            {kind === 'line' && data.series.map((s, k) => <path key={k} d={linePath(s.values)} fill="none" stroke={COLORS[k]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
            {kind === 'line' && data.series.map((s, k) => s.values.map((v, i) => {
              // The point that is read, the last one, and those without neighbours
              const alone = s.values[i - 1] == null && s.values[i + 1] == null;
              return v !== null && (i === at || i === count - 1 || alone) && <circle key={`${k} ${i}`} cx={middle(i)} cy={valueAt(v)} r={4} fill={COLORS[k]} stroke={SURFACE} strokeWidth={2} />;
            }))}

            {data.categories.map((name, i) => {
              if (sideways) return <text key={i} x={pad.left - 8} y={middle(i) + 4} textAnchor="end" fontSize={11} fill={SOFT}>{shorten(name, 19)}</text>;
              if (i % every !== 0) return null;
              const edge = kind === 'line' && count > 1;
              return <text key={i} x={middle(i)} y={height - 8} textAnchor={edge && i === 0 ? 'start' : edge && i === count - 1 ? 'end' : 'middle'} fontSize={11} fill={SOFT}>{shorten(name, 12)}</text>;
            })}
          </svg>
        )}
        {ready && at !== null && (
          <div
            role="status"
            className="absolute pointer-events-none rounded-lg px-2.5 py-1.5 z-10"
            style={{
              background: '#11111b', border: '1px solid rgba(255,255,255,0.15)', maxWidth: 220,
              ...(sideways
                ? { top: Math.min(middle(at) + 12, height - 30 - many * 18), right: 8 }
                : { top: 4, ...(middle(at) > size.width / 2 ? { right: size.width - middle(at) + 14 } : { left: middle(at) + 14 }) }),
            }}
          >
            <div className="truncate" style={{ color: SOFT }}>{data.axis ? `${data.axis}: ` : ''}{data.categories[at] || '(empty)'}</div>
            {data.series.map((s, k) => (
              <div key={k} className="flex items-center gap-1.5">
                <span style={{ width: 10, height: 2, background: COLORS[k], flexShrink: 0 }} />
                <strong>{s.values[at] === null ? '–' : formatValue(s.values[at])}</strong>
                <span className="truncate" style={{ color: SOFT }}>{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
