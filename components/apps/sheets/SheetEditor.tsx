'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseCsv, toCsv } from '@/lib/sheets/csv';
import { cellName, columnName, formatValue, FUNCTION_NAMES, shiftFormula, type Ref } from '@/lib/sheets/formula';
import { Calculator, deleteAt, hasHeading, insertAt, MAX_COLS, MAX_ROWS, setCells, sortRows, type Rows } from '@/lib/sheets/sheet';
import { TextSaver, type SaveStatus } from '@/lib/client/text-saver';
import { onFsChanged } from '@/lib/client/fs';
import { downloadNodes } from '@/lib/client/clipboard';
import { MAX_TEXT_BYTES } from '@/lib/files';
import { showToast } from '@/components/ui/Toast';
import { VersionHistory } from '@/components/files/VersionHistory';
import { chartData, type ChartKind, type Range } from '@/lib/sheets/chart';
import { SheetChart } from './SheetChart';
import { bounds, SheetGrid, type Selection } from './SheetGrid';

/** The chart is a view of some cells, remembered with the window: a .csv file has no place for it. */
export interface SheetChartState { kind: ChartKind; range: Range }

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'Saved', unsaved: '', saving: 'Saving…', error: 'Not saved yet: trying again', gone: 'Deleted or no longer shared with you',
};
const UNDO_STEPS = 100;

/** What was copied last: with its formulas, which the computer's clipboard does not get. */
let copied: { text: string; rows: Rows; from: Ref; cut: boolean } | null = null;

export function SheetEditor({ nodeId, fallbackName, widths, onWidths, chart, onChart, onLeave }: {
  nodeId: string;
  fallbackName: string;
  widths: Record<number, number>;
  onWidths: (widths: Record<number, number>) => void;
  chart: SheetChartState | null;
  onChart: (chart: SheetChartState | null) => void;
  onLeave: () => void;
}) {
  const [name, setName] = useState(fallbackName);
  const [rows, setRows] = useState<Rows | null>(null);
  const [access, setAccess] = useState<'OWNER' | 'EDITOR' | 'VIEWER'>('OWNER');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [selection, setSelection] = useState<Selection>({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } });
  const [draft, setDraft] = useState<{ ref: Ref; text: string; inBar: boolean } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showFunctions, setShowFunctions] = useState(false);
  const undo = useRef<Rows[]>([]);
  const redo = useRef<Rows[]>([]);
  const saver = useRef<TextSaver | null>(null);
  const shownText = useRef<string | null>(null); // the text the table was read from, or saved as
  const gridRef = useRef<HTMLDivElement>(null);

  // ─── Loading and saving ───────────────────────────────────────────────────

  useEffect(() => {
    let closed = false;
    const current = new TextSaver(nodeId, (next) => { if (!closed) setStatus(next); });
    saver.current = current;
    const load = async () => {
      if (current.hasUnsaved) return;
      const res = await fetch(`/api/fs/${nodeId}`, { credentials: 'include' }).catch(() => null);
      if (closed || current.hasUnsaved || !res) return;
      if (res.status === 403 || res.status === 404) return setStatus('gone');
      if (!res.ok) return;
      const { data } = await res.json();
      if (closed || current.hasUnsaved) return;
      setStatus('saved');
      setAccess(data.access);
      setName(data.node.name);
      const text: string = data.node.content ?? '';
      if (text === shownText.current) return; // our own change
      if (shownText.current !== null) { undo.current = []; redo.current = []; }
      shownText.current = text;
      setRows(parseCsv(text).slice(0, MAX_ROWS));
    };
    void load();
    const stop = onFsChanged(() => void load());
    const leaving = () => { if (document.visibilityState === 'hidden') void current.flush(true); };
    document.addEventListener('visibilitychange', leaving);
    return () => {
      closed = true;
      stop();
      document.removeEventListener('visibilitychange', leaving);
      void current.flush();
    };
  }, [nodeId]);

  const readOnly = access === 'VIEWER' || status === 'gone' || rows === null;

  const show = useCallback((next: Rows): boolean => {
    const text = toCsv(next);
    if (text.length > MAX_TEXT_BYTES) {
      showToast({ type: 'error', message: 'A spreadsheet can hold up to 1 MB' });
      return false;
    }
    shownText.current = text;
    setRows(next);
    saver.current?.edit(text);
    return true;
  }, []);

  const change = useCallback((next: Rows) => {
    if (readOnly || !rows || !show(next)) return;
    undo.current = [...undo.current.slice(1 - UNDO_STEPS), rows];
    redo.current = [];
  }, [readOnly, rows, show]);

  const step = useCallback((from: React.RefObject<Rows[]>, to: React.RefObject<Rows[]>) => {
    if (readOnly || !rows) return;
    const next = from.current.pop();
    if (!next) return;
    to.current.push(rows);
    show(next);
  }, [readOnly, rows, show]);

  // ─── Values ───────────────────────────────────────────────────────────────

  const calc = useMemo(() => new Calculator(rows ?? []), [rows]);
  const raw = (ref: Ref) => rows?.[ref.row]?.[ref.col] ?? '';
  const { top, bottom, left, right } = bounds(selection);

  const summary = useMemo(() => {
    const numbers: number[] = [];
    let filled = 0;
    for (let row = top; row <= Math.min(bottom, calc.size.rows - 1); row++) {
      for (let col = left; col <= Math.min(right, calc.size.cols - 1); col++) {
        const v = calc.value({ row, col });
        if (v !== null && v !== '') filled++;
        if (typeof v === 'number') numbers.push(v);
      }
    }
    if (filled < 2) return '';
    if (numbers.length < 2) return `Count: ${filled}`;
    const sum = numbers.reduce((a, b) => a + b, 0);
    return `Sum: ${formatValue(sum)}   Average: ${formatValue(sum / numbers.length)}   Count: ${filled}`;
  }, [calc, top, bottom, left, right]);

  const charted = useMemo(() => chart && chartData(calc, chart.range, chart.kind), [calc, chart]);

  /** The selected cells; for a single one the whole table. */
  const chartRange = (): Range => (top === bottom && left === right
    ? { top: 0, bottom: Math.max(0, calc.size.rows - 1), left: 0, right: Math.max(0, calc.size.cols - 1) }
    : { top, bottom, left, right });
  const rangeName = (r: Range) => `${cellName({ row: r.top, col: r.left })}:${cellName({ row: Math.min(r.bottom, MAX_ROWS - 1), col: Math.min(r.right, MAX_COLS - 1) })}`;

  // ─── Editing ──────────────────────────────────────────────────────────────

  const startEdit = (text?: string, inBar = false) => {
    if (!readOnly) setDraft({ ref: selection.focus, text: text ?? raw(selection.focus), inBar });
  };

  /** Keeps what was typed, and moves on. */
  function commit(rowStep = 0, colStep = 0) {
    if (!draft) return;
    if (draft.text !== raw(draft.ref)) change(setCells(rows!, [{ ...draft.ref, text: draft.text }]));
    setDraft(null);
    const next = {
      row: Math.max(0, Math.min(MAX_ROWS - 1, draft.ref.row + rowStep)),
      col: Math.max(0, Math.min(MAX_COLS - 1, draft.ref.col + colStep)),
    };
    setSelection({ anchor: next, focus: next });
    gridRef.current?.focus();
  }

  const cancel = () => { setDraft(null); gridRef.current?.focus(); };

  const selected = (fn: (ref: Ref) => string) =>
    Array.from({ length: bottom - top + 1 }, (_, r) => Array.from({ length: right - left + 1 }, (_, c) => fn({ row: top + r, col: left + c })));

  function clear() {
    const filled: Array<Ref & { text: string }> = [];
    for (let row = top; row <= Math.min(bottom, calc.size.rows - 1); row++) {
      for (let col = left; col <= right; col++) if (raw({ row, col })) filled.push({ row, col, text: '' });
    }
    if (filled.length > 0) change(setCells(rows!, filled));
  }

  function copy(e: React.ClipboardEvent, cut: boolean) {
    e.preventDefault();
    const lastRow = Math.min(bottom, Math.max(top, calc.size.rows - 1));
    const lastCol = Math.min(right, Math.max(left, calc.size.cols - 1));
    const part = (fn: (ref: Ref) => string) =>
      Array.from({ length: lastRow - top + 1 }, (_, r) => Array.from({ length: lastCol - left + 1 }, (_, c) => fn({ row: top + r, col: left + c })));
    // Others get the results; this app also remembers the formulas
    const text = part((ref) => (raw(ref).startsWith('=') ? calc.text(ref) : raw(ref)))
      .map((line) => line.map((c) => (/["\t\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join('\t')).join('\n');
    e.clipboardData.setData('text/plain', text);
    copied = { text, rows: part(raw), from: { row: top, col: left }, cut };
    if (cut && !readOnly) clear();
  }

  function paste(e: React.ClipboardEvent) {
    e.preventDefault();
    if (readOnly) return;
    const text = e.clipboardData.getData('text/plain').replace(/\r\n/g, '\n');
    if (!text && !copied) return;
    const own = copied && copied.text === text ? copied : null;
    const block = own ? own.rows : parseCsv(text, '\t');
    if (block.length === 0) return;
    const width = Math.max(...block.map((r) => r.length));
    // One copied cell fills everything that is selected
    const fill = block.length === 1 && width === 1;
    const height = fill ? bottom - top + 1 : block.length;
    const across = fill ? right - left + 1 : width;
    const changes: Array<Ref & { text: string }> = [];
    for (let r = 0; r < height; r++) for (let c = 0; c < across; c++) {
      const source = fill ? block[0][0] : block[r][c] ?? '';
      const target = { row: top + r, col: left + c };
      const from = own && { row: own.from.row + (fill ? 0 : r), col: own.from.col + (fill ? 0 : c) };
      changes.push({ ...target, text: from && !own.cut ? shiftFormula(source, target.row - from.row, target.col - from.col) : source });
    }
    change(setCells(rows!, changes));
    setSelection({ anchor: { row: top, col: left }, focus: { row: Math.min(MAX_ROWS, top + height) - 1, col: Math.min(MAX_COLS, left + across) - 1 } });
  }

  /** Copies the first selected row down, formulas included. */
  function fillDown() {
    if (bottom === top) return;
    const changes = selected((ref) => shiftFormula(raw({ row: top, col: ref.col }), ref.row - top, 0));
    change(setCells(rows!, changes.flatMap((line, r) => line.map((text, c) => ({ row: top + r, col: left + c, text })))));
  }

  /** Adds up the numbers above the cell, or left of it. */
  function autoSum() {
    const { row, col } = selection.focus;
    const isNumber = (ref: Ref) => typeof calc.value(ref) === 'number';
    let from = row;
    while (from > 0 && isNumber({ row: from - 1, col })) from--;
    if (from < row) return startEdit(`=SUM(${cellName({ row: from, col })}:${cellName({ row: row - 1, col })})`);
    from = col;
    while (from > 0 && isNumber({ row, col: from - 1 })) from--;
    startEdit(from < col ? `=SUM(${cellName({ row, col: from })}:${cellName({ row, col: col - 1 })})` : '=SUM(');
  }

  function sort(descending: boolean) {
    if (rows) change(sortRows(rows, left, descending, hasHeading(rows)));
  }

  const toolbar: Array<[label: string, icon: string, action: () => void]> = [
    ['Undo', '↶', () => step(undo, redo)],
    ['Redo', '↷', () => step(redo, undo)],
    ['Sum', 'Σ', autoSum],
    ['Sort A to Z by this column', 'A↓', () => sort(false)],
    ['Sort Z to A by this column', 'Z↓', () => sort(true)],
    ['Insert row above', '+row', () => change(insertAt(rows!, 'row', top, bottom - top + 1))],
    ['Insert column to the left', '+col', () => change(insertAt(rows!, 'col', left, right - left + 1))],
    ['Delete selected rows', '−row', () => change(deleteAt(rows!, 'row', top, bottom - top + 1))],
    ['Delete selected columns', '−col', () => change(deleteAt(rows!, 'col', left, right - left + 1))],
  ];

  const active = draft?.ref ?? selection.focus;
  const selectionName = top === bottom && left === right ? cellName(active) : `${cellName({ row: top, col: left })}:${cellName({ row: bottom, col: right })}`;

  return (
    <div className="relative flex flex-col h-full" style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      {/* Toolbar */}
      <div className="flex items-center gap-1 px-2 py-1.5 flex-shrink-0 text-xs overflow-x-auto whitespace-nowrap" style={{ background: 'rgba(0,0,0,0.2)', borderBottom: '1px solid rgba(255,255,255,0.06)', scrollbarWidth: 'none' }}>
        <button onClick={onLeave} className="px-2 py-1 rounded hover:bg-white/10" title="All spreadsheets" aria-label="All spreadsheets">←</button>
        <span className="font-medium truncate max-w-[180px] px-1" title={name}>{name}</span>
        {access === 'VIEWER' && <span className="px-2 py-0.5 rounded" style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}>View only</span>}
        <span role="status" className="px-1" style={{ color: status === 'error' || status === 'gone' ? '#f38ba8' : '#a6adc8' }}>{access !== 'VIEWER' && STATUS_TEXT[status]}</span>
        <div className="flex-1" />
        {!readOnly && toolbar.map(([label, icon, action]) => (
          <button key={label} onMouseDown={(e) => e.preventDefault()} onClick={action} className="px-2 py-1 rounded hover:bg-white/10" title={label} aria-label={label}>{icon}</button>
        ))}
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => onChart(chart ? null : { kind: 'columns', range: chartRange() })} aria-pressed={!!chart} className="px-2 py-1 rounded hover:bg-white/10" title="Chart of the selected cells" aria-label="Chart">📊</button>
        <button onClick={() => void downloadNodes([{ id: nodeId, name, type: 'FILE', parentId: null }])} className="px-2 py-1 rounded hover:bg-white/10" title="Download" aria-label="Download">⬇</button>
        {access !== 'VIEWER' && <button onClick={() => { void saver.current?.flush(); setShowHistory(true); }} className="px-2 py-1 rounded hover:bg-white/10" title="Version history" aria-label="Version history">🕘</button>}
      </div>

      {/* Formula bar */}
      <div className="relative flex items-center flex-shrink-0 text-xs" style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <span className="w-20 text-center truncate px-1" style={{ color: '#a6adc8' }} data-testid="cell-name">{selectionName}</span>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShowFunctions(!showFunctions)}
          disabled={readOnly}
          className="px-2 py-1.5 italic hover:bg-white/10 disabled:opacity-40"
          title="Functions"
          aria-label="Functions"
          aria-expanded={showFunctions}
        >ƒx</button>
        <input
          value={draft ? draft.text : raw(selection.focus)}
          readOnly={readOnly}
          onFocus={() => { if (!draft) startEdit(undefined, true); }}
          onChange={(e) => setDraft({ ref: active, text: e.target.value, inBar: true })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(1); }
            else if (e.key === 'Tab') { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); }
            else if (e.key === 'Escape') cancel();
          }}
          aria-label="Cell content"
          spellCheck={false}
          className="flex-1 min-w-0 px-2 py-1.5 outline-none font-mono"
          style={{ background: 'rgba(255,255,255,0.03)', color: '#cdd6f4' }}
        />
        {showFunctions && !readOnly && (
          <div className="absolute left-20 top-full z-20 p-2 rounded-lg grid grid-cols-4 gap-1 max-h-56 overflow-auto" style={{ background: '#181825', border: '1px solid rgba(255,255,255,0.12)', boxShadow: '0 10px 40px rgba(0,0,0,0.6)' }}>
            {FUNCTION_NAMES.map((fn) => (
              <button
                key={fn}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setShowFunctions(false); startEdit(`${draft?.text.startsWith('=') ? draft.text : '='}${fn}(`, draft?.inBar); }}
                className="px-2 py-1 rounded text-left font-mono hover:bg-white/10"
              >{fn}</button>
            ))}
          </div>
        )}
      </div>

      {rows === null ? (
        <div className="flex-1 flex items-center justify-center text-sm" style={{ color: '#a6adc8' }}>{status === 'gone' ? STATUS_TEXT.gone : 'Loading…'}</div>
      ) : (
        <SheetGrid
          ref={gridRef}
          rows={rows}
          calc={calc}
          selection={selection}
          onSelect={setSelection}
          draft={draft}
          onDraft={(text) => setDraft(draft && { ...draft, text })}
          onEdit={(text) => startEdit(text)}
          onCommit={commit}
          onCancel={cancel}
          widths={widths}
          onWidths={onWidths}
          onClear={() => { if (!readOnly) clear(); }}
          onUndo={() => step(undo, redo)}
          onRedo={() => step(redo, undo)}
          onFillDown={() => { if (!readOnly) fillDown(); }}
          onCopy={copy}
          onPaste={paste}
        />
      )}

      {chart && rows && (
        <SheetChart
          data={charted}
          kind={chart.kind}
          range={rangeName(chart.range)}
          onKind={(kind) => onChart({ ...chart, kind })}
          onUseSelection={rangeName(chartRange()) === rangeName(chart.range) ? null : () => onChart({ ...chart, range: chartRange() })}
          onClose={() => onChart(null)}
        />
      )}

      {/* Status bar */}
      <div className="px-3 py-1 text-xs flex-shrink-0 flex justify-between gap-3 whitespace-pre" style={{ borderTop: '1px solid rgba(255,255,255,0.06)', color: '#a6adc8' }}>
        <span>{rows ? `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}, columns A to ${columnName(Math.max(0, calc.size.cols - 1))}` : ''}</span>
        <span data-testid="summary">{summary}</span>
      </div>

      {showHistory && <VersionHistory node={{ id: nodeId, name }} onClose={() => setShowHistory(false)} />}
    </div>
  );
}
