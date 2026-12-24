'use client';

import { memo, Suspense, useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { TASKBAR_HEIGHT, useWindowStore, workArea, type WindowInstance } from '@/store/window.store';
import type { AppDefinition } from '@/registry/app-registry';
import { useIsMobile } from '@/hooks/useIsMobile';
import { zoneAt, zoneRect, type SnapZone } from '@/lib/window-snap';

interface Props {
  window: WindowInstance;
  app: AppDefinition;
  isTop: boolean;
}

const TITLEBAR_HEIGHT = 32;
const MIN_VISIBLE = 100; // px that must remain on screen
const DRAG_STARTS_AT = 4; // px; less is a click

const actions = () => useWindowStore.getState();
const current = (instanceId: string) => actions().windows.find((w) => w.instanceId === instanceId);

/**
 * Follows the pointer until it is released, also over frames (web pages,
 * previews), which would otherwise swallow its events.
 */
function track(e: ReactPointerEvent, onMove: (e: PointerEvent) => void, onEnd?: (e: PointerEvent) => void) {
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const stop = (ev: PointerEvent) => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', stop);
    el.removeEventListener('pointercancel', stop);
    onEnd?.(ev);
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
}

/** Memoized: moving one window must not render the others, or the app inside it. */
export const WindowFrame = memo(function WindowFrame({ window: win, app, isTop }: Props) {
  const isMobile = useIsMobile();
  const [snapZone, setSnapZone] = useState<SnapZone | null>(null);
  const id = win.instanceId;

  // ─── Compute actual window style ──────────────────────────────────────────
  const style: React.CSSProperties = isMobile || win.isMaximized
    ? {
        left: 0,
        top: 0,
        width: '100vw',
        height: `calc(100${isMobile ? 'dvh' : 'vh'} - ${TASKBAR_HEIGHT}px)`,
        borderRadius: 0,
        zIndex: win.zIndex,
      }
    : { left: win.x, top: win.y, width: win.width, height: win.height, zIndex: win.zIndex };

  if (win.isMinimized) style.display = 'none';

  // ─── Drag (title bar) ────────────────────────────────────────────────────

  function handleTitleBarPointerDown(e: ReactPointerEvent) {
    if (isMobile || e.button !== 0 || (e.target as HTMLElement).closest('.traffic-light')) return;
    const start = { x: e.clientX, y: e.clientY };
    let offset: { x: number; y: number } | null = null;
    let zone: SnapZone | null = null;

    track(
      e,
      (ev) => {
        if (!offset) {
          if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_STARTS_AT) return;
          // A maximized or snapped window gets its size back, under the pointer
          const before = current(id);
          if (!before) return;
          const share = before.isMaximized ? start.x / workArea().width : (start.x - before.x) / before.width;
          const top = before.isMaximized ? 0 : before.y;
          actions().unsnapWindow(id);
          const width = current(id)!.width;
          offset = { x: share * width, y: start.y - top };
        }
        const w = current(id);
        if (!w) return;
        const area = workArea();
        actions().moveWindow(
          id,
          Math.max(-w.width + MIN_VISIBLE, Math.min(ev.clientX - offset.x, area.width - MIN_VISIBLE)),
          Math.max(0, Math.min(ev.clientY - offset.y, area.height - TITLEBAR_HEIGHT)),
        );
        zone = zoneAt(ev.clientX, ev.clientY, area.width, area.height);
        setSnapZone(zone);
      },
      (ev) => {
        setSnapZone(null);
        if (zone && ev.type === 'pointerup') actions().snapWindow(id, zone);
      },
    );
  }

  // ─── Resize ──────────────────────────────────────────────────────────────

  function handleResizePointerDown(e: ReactPointerEvent, edge: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    actions().focusWindow(id);
    const { x, y, width, height } = win;
    const start = { x: e.clientX, y: e.clientY };
    const minW = app.minSize?.width ?? 300;
    const minH = app.minSize?.height ?? 200;

    track(e, (ev) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      let newX = x, newY = y, newW = width, newH = height;
      if (edge.includes('e')) newW = Math.max(minW, width + dx);
      if (edge.includes('s')) newH = Math.max(minH, height + dy);
      if (edge.includes('w')) {
        newW = Math.max(minW, width - dx);
        newX = x + (width - newW);
      }
      if (edge.includes('n')) {
        newH = Math.max(minH, height - dy);
        newY = y + (height - newH);
      }
      actions().resizeWindow(id, newW, newH, newX, newY);
    });
  }

  const toggleMaximized = () => (win.isMaximized ? actions().unmaximizeWindow(id) : actions().maximizeWindow(id));

  return (
    <div
      className={`window-container ${isTop ? 'focused' : ''} ${isMobile ? 'mobile' : ''}`}
      style={style}
      role="dialog"
      aria-label={win.title}
      onPointerDown={() => actions().focusWindow(id)}
    >
      {/* Title bar */}
      <div
        className="window-titlebar"
        onPointerDown={handleTitleBarPointerDown}
        onDoubleClick={isMobile ? undefined : (e) => { if (!(e.target as HTMLElement).closest('.traffic-light')) toggleMaximized(); }}
      >
        {/* Traffic lights */}
        <div className="window-traffic-lights">
          <button className="traffic-light close" onClick={() => actions().closeWindow(id)} title="Close" aria-label="Close">×</button>
          <button className="traffic-light minimize" onClick={() => actions().minimizeWindow(id)} title="Minimize" aria-label="Minimize">−</button>
          {!isMobile && (
            <button
              className="traffic-light maximize"
              onClick={toggleMaximized}
              title={win.isMaximized ? 'Restore' : 'Maximize'}
              aria-label={win.isMaximized ? 'Restore' : 'Maximize'}
            >+</button>
          )}
        </div>

        {/* Title */}
        <span className="flex-1 text-center text-xs font-medium truncate" style={{ color: '#cdd6f4', pointerEvents: 'none' }}>
          {win.title}
        </span>

        {/* App icon */}
        <span className="text-sm flex-shrink-0">{app.icon}</span>
      </div>

      {/* App content: the frame is there at once, also while the app is still loading */}
      <div className="window-content">
        <Suspense fallback={<Loading />}>
          <AppContent component={app.component} instanceId={id} appState={win.appState} />
        </Suspense>
      </div>

      {/* Resize handles */}
      {!win.isMaximized && !isMobile && EDGES.map((edge) => (
        <div
          key={edge}
          className="absolute z-10"
          style={{ ...RESIZE_STYLES[edge], cursor: RESIZE_CURSORS[edge], touchAction: 'none' }}
          onPointerDown={(e) => handleResizePointerDown(e, edge)}
        />
      ))}

      {snapZone && <SnapPreview zone={snapZone} />}
    </div>
  );
});

const AppContent = memo(function AppContent({ component: App, instanceId, appState }: {
  component: AppDefinition['component'];
  instanceId: string;
  appState: Record<string, unknown>;
}) {
  const onStateChange = useCallback((state: Record<string, unknown>) => actions().updateAppState(instanceId, state), [instanceId]);
  const onClose = useCallback(() => actions().closeWindow(instanceId), [instanceId]);
  return <App instanceId={instanceId} appState={appState} onStateChange={onStateChange} onClose={onClose} />;
});

function Loading() {
  return (
    <div className="absolute inset-0 flex items-center justify-center" style={{ background: '#1e1e2e' }} role="status" aria-label="Loading">
      <span className="w-6 h-6 rounded-full border-2 animate-spin" style={{ borderColor: 'rgba(137,180,250,0.25)', borderTopColor: '#89b4fa' }} />
    </div>
  );
}

/** Shows where the window will go. Outside the window, which clips what is in it. */
function SnapPreview({ zone }: { zone: SnapZone }) {
  const area = workArea();
  const { x, y, width, height } = zoneRect(zone, area.width, area.height);
  return createPortal(
    <div className="snap-preview" style={{ left: x + 6, top: y + 6, width: width - 12, height: height - 12 }} data-testid="snap-preview" />,
    document.body,
  );
}

const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;

const RESIZE_CURSORS: Record<string, string> = {
  n: 'ns-resize', s: 'ns-resize',
  e: 'ew-resize', w: 'ew-resize',
  ne: 'nesw-resize', sw: 'nesw-resize',
  nw: 'nwse-resize', se: 'nwse-resize',
};

const RESIZE_STYLES: Record<string, React.CSSProperties> = {
  n:  { top: 0, left: 4, right: 4, height: 4 },
  s:  { bottom: 0, left: 4, right: 4, height: 4 },
  e:  { right: 0, top: 4, bottom: 4, width: 4 },
  w:  { left: 0, top: 4, bottom: 4, width: 4 },
  ne: { top: 0, right: 0, width: 8, height: 8 },
  nw: { top: 0, left: 0, width: 8, height: 8 },
  se: { bottom: 0, right: 0, width: 8, height: 8 },
  sw: { bottom: 0, left: 0, width: 8, height: 8 },
};
