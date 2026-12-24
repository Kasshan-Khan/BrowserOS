'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NodeRef } from '@/lib/client/fs';
import { onFsChanged } from '@/lib/client/fs';
import { isPicture, setPicture } from '@/lib/client/wallpaper';
import type { AppWindowProps } from '@/registry/app-registry';
import { useWindowStore } from '@/store/window.store';

const MAX_ZOOM = 8;
const clamp = (zoom: number) => Math.min(MAX_ZOOM, Math.max(1, zoom));

/** A picture, and the others in its folder with the arrow keys. Zoom 1 is the whole picture. */
export function PictureViewer({ instanceId, appState, onStateChange }: AppWindowProps) {
  const id = appState.fileId as string;
  const name = (appState.fileName as string | undefined) ?? 'Picture';
  const parentId = appState.parentId as string | null | undefined;
  const src = `/api/fs/${encodeURIComponent(id)}/download`;

  const [pictures, setPictures] = useState<NodeRef[]>([]);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });

  useEffect(() => { setZoom(1); setSize(null); setFailed(false); }, [id]);

  // The other pictures. A picture that was shared on its own has none.
  useEffect(() => {
    if (!parentId) return;
    let closed = false;
    const load = async () => {
      const res = await fetch(`/api/fs?parentId=${encodeURIComponent(parentId)}`, { credentials: 'include' }).catch(() => null);
      if (closed || !res?.ok) return;
      const nodes: NodeRef[] = (await res.json()).data.nodes;
      if (!closed) setPictures(nodes.filter(isPicture).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    };
    void load();
    const stop = onFsChanged(() => void load());
    return () => { closed = true; stop(); };
  }, [parentId]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const observer = new ResizeObserver(() => setRoom({ width: el.offsetWidth, height: el.offsetHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const at = pictures.findIndex((p) => p.id === id);
  const go = useCallback((step: number) => {
    const next = at < 0 ? undefined : pictures[(at + step + pictures.length) % pictures.length];
    if (!next || next.id === id) return;
    onStateChange({ ...appState, fileId: next.id, fileName: next.name, mimeType: next.mimeType });
    useWindowStore.getState().updateTitle(instanceId, next.name);
  }, [appState, at, id, instanceId, onStateChange, pictures]);

  // Ctrl + wheel (and pinching on a touchpad) zooms the picture, not the page
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => clamp(z * Math.exp(-e.deltaY / 300)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // While zoomed in, the arrow keys move the picture
    if (e.key === 'ArrowRight' && zoom === 1) go(1);
    else if (e.key === 'ArrowLeft' && zoom === 1) go(-1);
    else if (e.key === '+' || e.key === '=') setZoom((z) => clamp(z * 1.5));
    else if (e.key === '-') setZoom((z) => clamp(z / 1.5));
    else if (e.key === '0') setZoom(1);
    else return;
    e.preventDefault();
  }

  // Dragging moves a picture that is larger than the window
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (zoom === 1 || e.button !== 0 || e.pointerType === 'touch') return;
    const el = e.currentTarget;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(e.pointerId);
  }
  function moveDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    e.currentTarget.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
    e.currentTarget.scrollTop = drag.current.top - (e.clientY - drag.current.y);
  }

  const fit = size && room.width > 0 ? Math.min(1, room.width / size.width, room.height / size.height) : 1;
  const shown = size && { width: size.width * fit * zoom, height: size.height * fit * zoom };

  return (
    <div className="flex flex-col h-full" style={{ background: '#11111b', color: '#cdd6f4' }}>
      <div className="flex items-center gap-1 px-3 py-1.5 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
        <span className="flex-1 min-w-0 truncate text-sm">{name}</span>
        {pictures.length > 1 && at >= 0 && (
          <>
            <ToolButton label="Previous picture" onClick={() => go(-1)}>‹</ToolButton>
            <span className="text-xs tabular-nums" style={{ color: '#a6adc8' }}>{at + 1} / {pictures.length}</span>
            <ToolButton label="Next picture" onClick={() => go(1)}>›</ToolButton>
          </>
        )}
        <ToolButton label="Zoom out" disabled={zoom === 1} onClick={() => setZoom((z) => clamp(z / 1.5))}>−</ToolButton>
        <ToolButton label="Zoom in" disabled={zoom === MAX_ZOOM} onClick={() => setZoom((z) => clamp(z * 1.5))}>+</ToolButton>
        <ToolButton label="Use as wallpaper" onClick={() => void setPicture({ id })}>🖥️</ToolButton>
        <a href={`${src}?download=1`} className="px-2 py-1 rounded text-xs hover:bg-white/10" style={{ color: '#89b4fa' }}>Download</a>
      </div>
      <div
        ref={stage} tabIndex={0} role="group" aria-label={`${name}. Arrow keys: other pictures. Plus and minus: zoom`}
        onKeyDown={handleKeyDown}
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onDoubleClick={() => setZoom((z) => (z === 1 ? 2.5 : 1))}
        className="flex-1 min-h-0 flex overflow-auto outline-none"
        style={{ cursor: zoom > 1 ? 'grab' : 'default', overflow: zoom === 1 ? 'hidden' : 'auto' }}
      >
        {failed ? (
          <p className="m-auto text-sm" style={{ color: '#a6adc8' }}>The picture could not be loaded. It may have been deleted.</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={id} src={src} alt={name} draggable={false}
            onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth || 1, height: e.currentTarget.naturalHeight || 1 })}
            onError={() => setFailed(true)}
            className="m-auto flex-shrink-0 select-none"
            style={shown ? { width: shown.width, height: shown.height, maxWidth: 'none' } : { visibility: 'hidden', maxWidth: '100%', maxHeight: '100%' }}
          />
        )}
      </div>
    </div>
  );
}

function ToolButton({ label, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} className="min-w-7 h-7 px-1.5 rounded text-sm hover:bg-white/10 disabled:opacity-40" {...rest}>{children}</button>
  );
}
