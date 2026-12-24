'use client';

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cellName, columnName, SheetError, type Ref } from '@/lib/sheets/formula';
import { MAX_COLS, MAX_ROWS, type Calculator, type Rows } from '@/lib/sheets/sheet';

export interface Selection { anchor: Ref; focus: Ref }

export const bounds = ({ anchor, focus }: Selection) => ({
  top: Math.min(anchor.row, focus.row), bottom: Math.max(anchor.row, focus.row),
  left: Math.min(anchor.col, focus.col), right: Math.max(anchor.col, focus.col),
});

const ROW_HEIGHT = 26;
const HEADER_WIDTH = 46;
const DEFAULT_WIDTH = 104;
const LINE = '1px solid rgba(255,255,255,0.07)';
const HEADER_STYLE = { background: '#181825', color: '#a6adc8', borderRight: LINE, borderBottom: LINE };

// Where a click on a cell adds its name to the formula instead of leaving it
const WANTS_REF = /[=(,;:+\-*/^&<>]\s*$/;

interface Props {
  rows: Rows;
  calc: Calculator;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  draft: { ref: Ref; text: string; inBar: boolean } | null;
  onDraft: (text: string) => void;
  onEdit: (text?: string) => void;
  onCommit: (rowStep?: number, colStep?: number) => void;
  onCancel: () => void;
  widths: Record<number, number>;
  onWidths: (widths: Record<number, number>) => void;
  onClear: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onFillDown: () => void;
  onCopy: (e: React.ClipboardEvent, cut: boolean) => void;
  onPaste: (e: React.ClipboardEvent) => void;
}

const clamp = (n: number, max: number) => Math.max(0, Math.min(max - 1, n));

/** Draws only the cells that can be seen, so large tables scroll as fast as small ones. */
export const SheetGrid = forwardRef<HTMLDivElement, Props>(function SheetGrid(p, ref) {
  const { rows, calc, selection, draft, widths } = p;
  const box = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => box.current!);
  const [view, setView] = useState({ top: 0, left: 0, width: 900, height: 600 });
  const [dragWidth, setDragWidth] = useState<{ col: number; width: number } | null>(null);
  const drag = useRef<'cells' | 'rows' | 'cols' | { base: string; from: Ref } | null>(null);

  const rowCount = Math.min(MAX_ROWS, Math.max(100, rows.length + 50, selection.focus.row + 20));
  const colCount = Math.min(MAX_COLS, Math.max(26, calc.size.cols + 5, selection.focus.col + 5));

  // Where each column starts, and the right end of the last
  const starts = useMemo(() => {
    const list = [0];
    for (let col = 0; col < colCount; col++) list.push(list[col] + (dragWidth?.col === col ? dragWidth.width : widths[col] ?? DEFAULT_WIDTH));
    return list;
  }, [colCount, widths, dragWidth]);

  useEffect(() => {
    const el = box.current!;
    const update = () => setView({ top: el.scrollTop, left: el.scrollLeft, width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    if (!document.activeElement || !el.closest('.window-container')?.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => { observer.disconnect(); el.removeEventListener('scroll', update); };
  }, []);

  // Keep the current cell in sight
  const { row: focusRow, col: focusCol } = selection.focus;
  useLayoutEffect(() => {
    if (drag.current === 'rows' || drag.current === 'cols') return;
    const el = box.current!;
    const [top, left, right] = [focusRow * ROW_HEIGHT, starts[focusCol], starts[focusCol + 1]];
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + 2 * ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * ROW_HEIGHT - el.clientHeight;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right + HEADER_WIDTH > el.scrollLeft + el.clientWidth) el.scrollLeft = right + HEADER_WIDTH - el.clientWidth;
    // Only when the selection moves, not when a column gets wider
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRow, focusCol]);

  const firstRow = Math.max(0, Math.floor(view.top / ROW_HEIGHT) - 2);
  const lastRow = Math.min(rowCount - 1, Math.ceil((view.top + view.height) / ROW_HEIGHT) + 2);
  let firstCol = 0;
  while (firstCol < colCount - 1 && starts[firstCol + 1] < view.left) firstCol++;
  let lastCol = firstCol;
  while (lastCol < colCount - 1 && starts[lastCol + 1] < view.left + view.width) lastCol++;

  const area = bounds(selection);

  // ─── Mouse ────────────────────────────────────────────────────────────────

  function refAt(e: { clientX: number; clientY: number }): Ref {
    const el = box.current!;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left + el.scrollLeft - HEADER_WIDTH;
    const y = e.clientY - rect.top + el.scrollTop - ROW_HEIGHT;
    let col = 0;
    while (col < colCount - 1 && starts[col + 1] <= x) col++;
    return { row: clamp(Math.floor(y / ROW_HEIGHT), rowCount), col };
  }

  function handlePointerDown(e: React.PointerEvent) {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target.closest('input') || target.dataset.resize) return;
    const el = box.current!;
    const rect = el.getBoundingClientRect();
    if (e.clientX > rect.left + el.clientWidth || e.clientY > rect.top + el.clientHeight) return; // scroll bars
    const at = refAt(e);
    const inHeader = e.clientY - rect.top < ROW_HEIGHT;
    const inRowHeader = e.clientX - rect.left < HEADER_WIDTH;

    if (draft?.text.startsWith('=') && WANTS_REF.test(draft.text) && !inHeader && !inRowHeader) {
      e.preventDefault(); // stay in the formula
      drag.current = { base: draft.text, from: at };
      p.onDraft(draft.text + cellName(at));
    } else {
      if (draft) p.onCommit();
      drag.current = inHeader ? 'cols' : inRowHeader ? 'rows' : 'cells';
      const whole = { row: Math.max(0, calc.size.rows - 1), col: Math.max(0, calc.size.cols - 1) };
      if (inHeader && inRowHeader) p.onSelect({ anchor: { row: 0, col: 0 }, focus: whole });
      else if (inHeader) p.onSelect({ anchor: { row: 0, col: e.shiftKey ? selection.anchor.col : at.col }, focus: { row: whole.row, col: at.col } });
      else if (inRowHeader) p.onSelect({ anchor: { row: e.shiftKey ? selection.anchor.row : at.row, col: 0 }, focus: { row: at.row, col: whole.col } });
      else p.onSelect({ anchor: e.shiftKey ? selection.anchor : at, focus: at });
      el.focus({ preventScroll: true });
    }
    if (e.pointerType === 'mouse') el.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent) {
    const mode = drag.current;
    if (!mode || e.pointerType !== 'mouse' || !(e.buttons & 1)) return;
    const at = refAt(e);
    if (typeof mode === 'object') {
      const same = at.row === mode.from.row && at.col === mode.from.col;
      p.onDraft(mode.base + cellName(mode.from) + (same ? '' : `:${cellName(at)}`));
      return;
    }
    const focus = { row: mode === 'cols' ? selection.focus.row : at.row, col: mode === 'rows' ? selection.focus.col : at.col };
    if (focus.row !== selection.focus.row || focus.col !== selection.focus.col) p.onSelect({ anchor: selection.anchor, focus });
  }

  function startResize(e: React.PointerEvent, col: number) {
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = starts[col + 1] - starts[col];
    let width = startWidth;
    const move = (ev: PointerEvent) => {
      width = Math.round(Math.max(30, Math.min(800, startWidth + ev.clientX - startX)));
      setDragWidth({ col, width });
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setDragWidth(null);
      if (width !== startWidth) p.onWidths({ ...widths, [col]: width });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  // ─── Keyboard ─────────────────────────────────────────────────────────────

  function move(rowStep: number, colStep: number, extend: boolean) {
    const focus = { row: clamp(selection.focus.row + rowStep, MAX_ROWS), col: clamp(selection.focus.col + colStep, MAX_COLS) };
    p.onSelect({ anchor: extend ? selection.anchor : focus, focus });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.target !== box.current) return; // the field in a cell has its own keys
    const mod = e.ctrlKey || e.metaKey;
    const page = Math.max(1, Math.floor(view.height / ROW_HEIGHT) - 2);
    const actions: Record<string, () => void> = mod
      ? {
          z: () => (e.shiftKey ? p.onRedo() : p.onUndo()),
          y: p.onRedo,
          d: p.onFillDown,
          a: () => p.onSelect({ anchor: { row: 0, col: 0 }, focus: { row: Math.max(0, calc.size.rows - 1), col: Math.max(0, calc.size.cols - 1) } }),
          home: () => move(-MAX_ROWS, -MAX_COLS, e.shiftKey),
          end: () => p.onSelect({ anchor: e.shiftKey ? selection.anchor : { row: Math.max(0, calc.size.rows - 1), col: Math.max(0, calc.size.cols - 1) }, focus: { row: Math.max(0, calc.size.rows - 1), col: Math.max(0, calc.size.cols - 1) } }),
        }
      : {
          arrowup: () => move(-1, 0, e.shiftKey),
          arrowdown: () => move(1, 0, e.shiftKey),
          arrowleft: () => move(0, -1, e.shiftKey),
          arrowright: () => move(0, 1, e.shiftKey),
          enter: () => move(e.shiftKey ? -1 : 1, 0, false),
          tab: () => move(0, e.shiftKey ? -1 : 1, false),
          pageup: () => move(-page, 0, e.shiftKey),
          pagedown: () => move(page, 0, e.shiftKey),
          home: () => move(0, -MAX_COLS, e.shiftKey),
          f2: () => p.onEdit(),
          delete: p.onClear,
          backspace: p.onClear,
        };
    const action = e.altKey ? undefined : actions[e.key.toLowerCase()];
    if (action) {
      e.preventDefault();
      action();
    } else if (!mod && !e.altKey && e.key.length === 1) {
      e.preventDefault();
      p.onEdit(e.key);
    }
  }

  // ─── Drawing ──────────────────────────────────────────────────────────────

  const cells: React.ReactNode[] = [];
  for (let row = firstRow; row <= lastRow; row++) {
    for (let col = firstCol; col <= lastCol; col++) {
      if (draft && !draft.inBar && draft.ref.row === row && draft.ref.col === col) continue;
      const raw = rows[row]?.[col] ?? '';
      const value = raw ? calc.value({ row, col }) : null;
      const isError = value instanceof SheetError;
      const inArea = row >= area.top && row <= area.bottom && col >= area.left && col <= area.right;
      cells.push(
        <div
          key={`${row},${col}`}
          role="gridcell"
          aria-selected={inArea}
          data-cell={cellName({ row, col })}
          title={raw.length > 12 || isError ? raw : undefined}
          className="absolute px-1.5 truncate whitespace-pre"
          style={{
            top: row * ROW_HEIGHT, left: starts[col], width: starts[col + 1] - starts[col], height: ROW_HEIGHT, lineHeight: `${ROW_HEIGHT - 1}px`,
            borderRight: LINE, borderBottom: LINE,
            textAlign: typeof value === 'number' ? 'right' : typeof value === 'boolean' || isError ? 'center' : 'left',
            color: isError ? '#f38ba8' : undefined,
            background: inArea ? 'rgba(137,180,250,0.14)' : undefined,
          }}
        >
          {raw.startsWith('=') ? calc.text({ row, col }) : raw}
        </div>,
      );
    }
  }

  const active = draft?.ref ?? selection.focus;
  return (
    <div
      ref={box}
      role="grid"
      aria-label="Cells"
      aria-rowcount={rowCount}
      aria-colcount={colCount}
      tabIndex={0}
      className="flex-1 min-h-0 overflow-auto outline-none text-xs select-none"
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => { drag.current = null; }}
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('input') && (e.target as HTMLElement).dataset.cell) p.onEdit(); }}
      onCopy={(e) => { if (e.target === box.current) p.onCopy(e, false); }}
      onCut={(e) => { if (e.target === box.current) p.onCopy(e, true); }}
      onPaste={(e) => { if (e.target === box.current) p.onPaste(e); }}
    >
      <div className="relative" style={{ width: HEADER_WIDTH + starts[colCount], height: (rowCount + 1) * ROW_HEIGHT }}>
        {/* Column names */}
        <div className="sticky top-0 z-[3]" style={{ height: ROW_HEIGHT }}>
          <div className="sticky left-0 z-[1] inline-block align-top" style={{ ...HEADER_STYLE, width: HEADER_WIDTH, height: ROW_HEIGHT }} />
          {Array.from({ length: lastCol - firstCol + 1 }, (_, i) => firstCol + i).map((col) => (
            <div
              key={col}
              role="columnheader"
              className="absolute top-0 text-center"
              style={{ ...HEADER_STYLE, left: HEADER_WIDTH + starts[col], width: starts[col + 1] - starts[col], height: ROW_HEIGHT, lineHeight: `${ROW_HEIGHT}px`, ...(col >= area.left && col <= area.right && { color: '#89b4fa' }) }}
            >
              {columnName(col)}
              <span data-resize="1" className="absolute top-0 -right-1 w-2 h-full z-[1]" style={{ cursor: 'col-resize', touchAction: 'none' }} onPointerDown={(e) => startResize(e, col)} />
            </div>
          ))}
        </div>
        {/* Row numbers */}
        <div className="sticky left-0 z-[2]" style={{ width: HEADER_WIDTH, height: 0 }}>
          {Array.from({ length: lastRow - firstRow + 1 }, (_, i) => firstRow + i).map((row) => (
            <div
              key={row}
              role="rowheader"
              className="absolute text-center"
              style={{ ...HEADER_STYLE, top: row * ROW_HEIGHT, width: HEADER_WIDTH, height: ROW_HEIGHT, lineHeight: `${ROW_HEIGHT}px`, ...(row >= area.top && row <= area.bottom && { color: '#89b4fa' }) }}
            >
              {row + 1}
            </div>
          ))}
        </div>
        {/* Cells */}
        <div className="absolute" style={{ top: ROW_HEIGHT, left: HEADER_WIDTH }}>
          {cells}
          <div
            className="absolute pointer-events-none"
            style={{ top: active.row * ROW_HEIGHT - 1, left: starts[active.col] - 1, width: starts[active.col + 1] - starts[active.col] + 1, height: ROW_HEIGHT + 1, border: '2px solid #89b4fa' }}
          />
          {draft && !draft.inBar && (
            <input
              autoFocus
              value={draft.text}
              onChange={(e) => p.onDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); p.onCommit(e.shiftKey ? -1 : 1); }
                else if (e.key === 'Tab') { e.preventDefault(); p.onCommit(0, e.shiftKey ? -1 : 1); }
                else if (e.key === 'Escape') p.onCancel();
              }}
              aria-label={`Cell ${cellName(draft.ref)}`}
              spellCheck={false}
              className="absolute px-1.5 outline-none z-[1]"
              style={{
                top: draft.ref.row * ROW_HEIGHT, left: starts[draft.ref.col], height: ROW_HEIGHT - 1,
                width: Math.max(starts[draft.ref.col + 1] - starts[draft.ref.col], Math.min(400, draft.text.length * 7.5 + 20)),
                background: '#313244', color: '#cdd6f4', boxShadow: '0 0 0 2px #89b4fa',
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
});
