'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { VersionHistory } from '@/components/files/VersionHistory';
import { showToast } from '@/components/ui/Toast';
import { ensureHomeFolder, onFsChanged, uploadFiles, drawingTitle } from '@/lib/client/fs';
import { TextSaver, type SaveStatus } from '@/lib/client/text-saver';
import { drawShape, fontSize, PAPER, parseDrawing, serializeDrawing, simplify, straighten, FONT, type Shape } from '@/lib/draw/drawing';
import { MAX_TEXT_BYTES } from '@/lib/files';

type Tool = Shape['kind'];

const TOOLS: Array<{ tool: Tool; icon: string; label: string }> = [
  { tool: 'pen', icon: '✏️', label: 'Pen' }, { tool: 'erase', icon: '🧽', label: 'Eraser' }, { tool: 'line', icon: '╱', label: 'Line' },
  { tool: 'arrow', icon: '↗', label: 'Arrow' }, { tool: 'box', icon: '▭', label: 'Rectangle' }, { tool: 'oval', icon: '◯', label: 'Oval' }, { tool: 'text', icon: 'T', label: 'Text' },
];
const COLORS: Array<[color: string, name: string]> = [
  ['#1e1e2e', 'Black'], ['#6c6f85', 'Gray'], ['#ffffff', 'White'], ['#d20f39', 'Red'], ['#fe640b', 'Orange'], ['#f9c80e', 'Yellow'],
  ['#40a02b', 'Green'], ['#04a5e5', 'Light blue'], ['#1e66f5', 'Blue'], ['#8839ef', 'Purple'], ['#ea76cb', 'Pink'], ['#8b5a2b', 'Brown'],
];
const SIZES: Array<[size: number, name: string]> = [[3, 'Thin'], [8, 'Medium'], [18, 'Thick'], [40, 'Very thick']];
const STATUS_TEXT: Record<SaveStatus, string> = { saved: 'Saved', unsaved: 'Not saved yet', saving: 'Saving…', error: 'Not saved: trying again', gone: 'This drawing was deleted or is no longer shared with you' };

export function DrawingEditor({ nodeId, fallbackName, onLeave }: { nodeId: string; fallbackName: string; onLeave: () => void }) {
  const [name, setName] = useState(fallbackName);
  const [shapes, setShapes] = useState<Shape[] | null>(null); // null: loading
  const [damaged, setDamaged] = useState(false);
  const [redo, setRedo] = useState<Shape[]>([]);
  const [access, setAccess] = useState<'OWNER' | 'EDITOR' | 'VIEWER'>('OWNER');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [showHistory, setShowHistory] = useState(false);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0][0]);
  const [size, setSize] = useState(8);
  const [fill, setFill] = useState(false);
  const [text, showText] = useState<{ x: number; y: number; value: string } | null>(null);
  // Enter, a click and leaving the field all finish it: only the first one may
  const typing = useRef(text);
  const setText = (next: typeof text) => { typing.current = next; showText(next); };
  const saver = useRef<TextSaver | null>(null);
  const shownText = useRef<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const finished = useRef<HTMLCanvasElement | null>(null); // everything but the line being drawn
  const drawing = useRef<Shape | null>(null);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0);

  useEffect(() => {
    let closed = false;
    const current = new TextSaver(nodeId, (next) => { if (!closed) setStatus(next); });
    saver.current = current;
    const load = async () => {
      if (current.hasUnsaved || drawing.current) return;
      const res = await fetch(`/api/fs/${nodeId}`, { credentials: 'include' }).catch(() => null);
      if (closed || current.hasUnsaved || drawing.current || !res) return;
      if (res.status === 403 || res.status === 404) return setStatus('gone');
      if (!res.ok) return;
      const { data } = await res.json();
      if (closed || current.hasUnsaved || drawing.current) return;
      setStatus('saved');
      setAccess(data.access);
      setName(data.node.name);
      const content: string = data.node.content ?? '';
      if (content === shownText.current) return; // our own change
      shownText.current = content;
      const read = parseDrawing(content);
      setDamaged(read === null);
      setShapes(read);
      setRedo([]);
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

  const readOnly = access === 'VIEWER' || status === 'gone' || shapes === null;

  // The paper is as large as fits
  useEffect(() => {
    if (!stage) return;
    const observer = new ResizeObserver(() => setScale(Math.max(0.05, Math.min((stage.clientWidth - 16) / PAPER.width, (stage.clientHeight - 16) / PAPER.height))));
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);

  const paint = useCallback(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !finished.current) return;
    ctx.drawImage(finished.current, 0, 0);
    if (drawing.current) drawShape(ctx, drawing.current);
  }, []);

  // A new last shape is added to the picture; anything else draws all of them again
  const painted = useRef<Shape[]>([]);
  useEffect(() => {
    if (!shapes) return;
    const layer = finished.current ??= Object.assign(document.createElement('canvas'), { width: PAPER.width, height: PAPER.height });
    const ctx = layer.getContext('2d')!;
    const before = painted.current;
    const added = before.length > 0 && shapes.length === before.length + 1 && shapes[before.length - 1] === before[before.length - 1];
    if (!added) {
      ctx.fillStyle = PAPER.color;
      ctx.fillRect(0, 0, PAPER.width, PAPER.height);
    }
    for (const shape of added ? shapes.slice(-1) : shapes) drawShape(ctx, shape);
    painted.current = shapes;
    paint();
  }, [shapes, paint]);

  const change = useCallback((next: Shape[], undone: Shape[] = []): void => {
    const content = serializeDrawing(next);
    if (content.length > MAX_TEXT_BYTES) return showToast({ type: 'error', message: 'This drawing is full. Start a new one to go on' });
    shownText.current = content;
    setShapes(next);
    setRedo(undone);
    saver.current?.edit(content);
  }, []);

  const undoLast = () => { if (!readOnly && shapes.length > 0) change(shapes.slice(0, -1), [...redo, shapes[shapes.length - 1]]); };
  const redoLast = () => { if (!readOnly && redo.length > 0) change([...shapes, redo[redo.length - 1]], redo.slice(0, -1)); };

  // ─── Drawing ──────────────────────────────────────────────────────────────

  const pointOf = (e: { clientX: number; clientY: number }): [number, number] => {
    const box = canvas.current!.getBoundingClientRect();
    return [Math.round((e.clientX - box.left) * (PAPER.width / box.width)), Math.round((e.clientY - box.top) * (PAPER.height / box.height))];
  };

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    if (readOnly || e.button !== 0 || drawing.current) return;
    const [x, y] = pointOf(e);
    if (typing.current) return finishText();
    if (tool === 'text') return setText({ x, y, value: '' });
    e.currentTarget.setPointerCapture(e.pointerId);
    const points = tool === 'pen' || tool === 'erase' ? [x, y] : [x, y, x, y];
    drawing.current = tool === 'box' || tool === 'oval' ? { kind: tool, color, size, points, fill } : { kind: tool, color, size: tool === 'erase' ? size * 2.5 : size, points };
    paint();
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    const shape = drawing.current;
    if (!shape || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (shape.kind === 'pen' || shape.kind === 'erase') {
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const each of events.length > 0 ? events : [e]) shape.points.push(...pointOf(each));
    } else {
      const points = [shape.points[0], shape.points[1], ...pointOf(e)];
      shape.points = e.shiftKey ? straighten(shape.kind, points) : points;
    }
    paint();
  }

  function end(e: React.PointerEvent<HTMLCanvasElement>) {
    const shape = drawing.current;
    if (!shape || !shapes || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    drawing.current = null;
    const free = shape.kind === 'pen' || shape.kind === 'erase';
    // A click with a shape draws nothing
    if (!free && Math.hypot(shape.points[2] - shape.points[0], shape.points[3] - shape.points[1]) < 3) return paint();
    change([...shapes, free ? { ...shape, points: simplify(shape.points) } : shape]);
  }

  function finishText() {
    const done = typing.current;
    if (!done) return;
    setText(null);
    if (done.value.trim() && shapes) change([...shapes, { kind: 'text', color, size, points: [done.x, done.y], text: done.value.trim() }]);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.target as HTMLElement).tagName === 'INPUT') return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) undoLast();
    else if (key === 'y' || key === 'z') redoLast();
    else return;
    e.preventDefault();
  }

  async function saveAsPicture() {
    const blob = await new Promise<Blob | null>((resolve) => finished.current ? finished.current.toBlob(resolve, 'image/png') : resolve(null));
    if (!blob) return showToast({ type: 'error', message: 'The picture could not be made' });
    const pictures = await ensureHomeFolder('Pictures').catch(() => null);
    const time = new Date().toLocaleString('sv').slice(0, 19).replace(/:/g, '.');
    await uploadFiles([new File([blob], `${drawingTitle(name)} ${time}.png`, { type: 'image/png' })], pictures?.folder.id ?? null);
  }

  const button = 'h-8 min-w-8 px-1.5 rounded flex items-center justify-center text-sm hover:bg-white/10 disabled:opacity-40 flex-shrink-0';
  const chosen = { background: 'rgba(137,180,250,0.25)', outline: '1px solid #89b4fa' };

  return (
    <div className="relative flex flex-col h-full outline-none" tabIndex={-1} onKeyDown={handleKeyDown} style={{ background: '#1e1e2e', color: '#cdd6f4' }}>
      <div className="flex items-center gap-1 px-2 py-1 text-xs flex-shrink-0" style={{ background: 'rgba(0,0,0,0.2)' }}>
        <button onClick={onLeave} className={button} title="All drawings" aria-label="All drawings">←</button>
        <span className="font-medium truncate" title={name}>{drawingTitle(name)}</span>
        {access === 'VIEWER' && <span className="px-2 py-0.5 rounded flex-shrink-0" style={{ background: 'rgba(249,226,175,0.15)', color: '#f9e2af' }}>View only</span>}
        <span role="status" className="px-1 truncate" style={{ color: status === 'error' || status === 'gone' ? '#f38ba8' : '#a6adc8' }}>{access !== 'VIEWER' && shapes && STATUS_TEXT[status]}</span>
        <div className="flex-1" />
        <button onClick={undoLast} disabled={readOnly || shapes.length === 0} className={button} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
        <button onClick={redoLast} disabled={readOnly || redo.length === 0} className={button} title="Redo (Ctrl+Y)" aria-label="Redo">↷</button>
        <button onClick={() => void saveAsPicture()} disabled={!shapes} className={button} title="Save as a picture (PNG) in Pictures">🖼️ PNG</button>
        {access !== 'VIEWER' && <button onClick={() => { void saver.current?.flush(); setShowHistory(true); }} className={button} title="Version history" aria-label="Version history">🕘</button>}
      </div>

      {!readOnly && (
        <div role="toolbar" aria-label="Drawing tools" className="flex items-center gap-1 px-2 py-1 flex-shrink-0 overflow-x-auto" style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', scrollbarWidth: 'none' }}>
          {TOOLS.map((t) => (
            <button key={t.tool} onClick={() => { finishText(); setTool(t.tool); }} aria-pressed={tool === t.tool} aria-label={t.label} title={t.label} className={button} style={tool === t.tool ? chosen : undefined}>{t.icon}</button>
          ))}
          <button onClick={() => setFill(!fill)} disabled={tool !== 'box' && tool !== 'oval'} aria-pressed={fill} title="Fill rectangles and ovals" className={button} style={fill ? chosen : undefined}>Fill</button>
          <Gap />
          {SIZES.map(([value, label]) => (
            <button key={value} onClick={() => setSize(value)} aria-pressed={size === value} aria-label={label} title={label} className={button} style={size === value ? chosen : undefined}>
              <span className="rounded-full" style={{ width: 4 + value / 2.5, height: 4 + value / 2.5, background: 'currentColor' }} />
            </button>
          ))}
          <Gap />
          {COLORS.map(([value, label]) => (
            <button
              key={value} onClick={() => { setColor(value); if (tool === 'erase') setTool('pen'); }} aria-pressed={color === value} aria-label={label} title={label}
              className="w-6 h-6 rounded-full flex-shrink-0" style={{ background: value, border: '1px solid rgba(255,255,255,0.35)', outline: color === value ? '2px solid #89b4fa' : 'none', outlineOffset: 1 }}
            />
          ))}
        </div>
      )}

      <div ref={setStage} className="flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        {shapes ? (
          <div className="relative" style={{ width: PAPER.width * scale, height: PAPER.height * scale }}>
            <canvas
              ref={(el) => { canvas.current = el; if (el) paint(); }} width={PAPER.width} height={PAPER.height} role="img" aria-label={`Drawing with ${shapes.length} ${shapes.length === 1 ? 'part' : 'parts'}`}
              onMouseDown={(e) => { if (tool === 'text') e.preventDefault(); /* the field for the text keeps the focus */ }}
              onPointerDown={start} onPointerMove={move} onPointerUp={end}
              onPointerCancel={() => { drawing.current = null; paint(); }}
              className="w-full h-full rounded" style={{ touchAction: 'none', cursor: readOnly ? 'default' : tool === 'text' ? 'text' : 'crosshair', background: PAPER.color }}
            />
            {text && (
              <input
                autoFocus value={text.value} onChange={(e) => setText({ ...text, value: e.target.value })} onBlur={finishText} maxLength={200} aria-label="Text to draw"
                onKeyDown={(e) => { if (e.key === 'Enter') finishText(); else if (e.key === 'Escape') setText(null); }}
                className="absolute bg-transparent outline-dashed outline-1 outline-blue-500 p-0"
                style={{ left: text.x * scale, top: text.y * scale, transform: 'translateY(-50%)', width: (PAPER.width - text.x) * scale, color, fontSize: fontSize(size) * scale, fontFamily: FONT, lineHeight: 1.3 }}
              />
            )}
          </div>
        ) : (
          <p className="text-sm" style={{ color: '#a6adc8' }}>{damaged ? 'This file is not a drawing, or it is damaged. Its version history may have an earlier one.' : status === 'gone' ? '' : 'Loading…'}</p>
        )}
      </div>
      {showHistory && <VersionHistory node={{ id: nodeId, name }} onClose={() => setShowHistory(false)} />}
    </div>
  );
}

const Gap = () => <span className="w-px h-5 mx-1 flex-shrink-0" style={{ background: 'rgba(255,255,255,0.15)' }} />;
