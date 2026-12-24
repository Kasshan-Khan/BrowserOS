import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { zoneRect, type SnapZone } from '@/lib/window-snap';

export interface WindowInstance {
  instanceId: string;
  appId: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isMinimized: boolean;
  isMaximized: boolean;
  zIndex: number;
  appState: Record<string, unknown>;
  /** Size before it was snapped to a side; it gets it back when dragged away */
  unsnapped?: { width: number; height: number };
}

interface WindowStore {
  windows: WindowInstance[];
  maxZIndex: number;

  // Actions
  openWindow: (window: Omit<WindowInstance, 'zIndex'>) => void;
  closeWindow: (instanceId: string) => void;
  focusWindow: (instanceId: string) => void;
  minimizeWindow: (instanceId: string) => void;
  restoreWindow: (instanceId: string) => void;
  maximizeWindow: (instanceId: string) => void;
  unmaximizeWindow: (instanceId: string) => void;
  moveWindow: (instanceId: string, x: number, y: number) => void;
  resizeWindow: (instanceId: string, width: number, height: number, x?: number, y?: number) => void;
  snapWindow: (instanceId: string, zone: SnapZone) => void;
  unsnapWindow: (instanceId: string) => void;
  minimizeAll: () => void;
  updateAppState: (instanceId: string, appState: Record<string, unknown>) => void;
  updateTitle: (instanceId: string, title: string) => void;
  setWindows: (windows: WindowInstance[]) => void;
}

const BASE_Z = 100;
export const TASKBAR_HEIGHT = 48;

/** The part of the screen windows can use. */
export const workArea = () => ({ width: window.innerWidth, height: window.innerHeight - TASKBAR_HEIGHT });

/** Moves a new window up and left, and makes it smaller if needed, so that all of it can be seen. */
function fitToScreen<T extends { x: number; y: number; width: number; height: number }>(w: T): T {
  if (typeof window === 'undefined') return w;
  const area = workArea();
  const width = Math.min(w.width, Math.max(320, area.width - 16));
  const height = Math.min(w.height, Math.max(240, area.height - 16));
  return {
    ...w, width, height,
    x: Math.round(Math.max(8, Math.min(w.x, area.width - width - 8))),
    y: Math.round(Math.max(8, Math.min(w.y, area.height - height - 8))),
  };
}

/** Identifies the document a window shows, or null for a plain app window. */
function documentKey(w: { appState?: Record<string, unknown> }): string | null {
  const fileId = w.appState?.fileId;
  if (typeof fileId !== 'string' || !fileId) return null;
  const session = w.appState?.collabSession as { sessionId?: unknown } | undefined;
  const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : '';
  return `${fileId}|${sessionId}`;
}

/** The window in front, if any is open. */
export function topWindow(windows: WindowInstance[]): WindowInstance | null {
  let top: WindowInstance | null = null;
  for (const w of windows) if (!w.isMinimized && (!top || w.zIndex > top.zIndex)) top = w;
  return top;
}

export const useWindowStore = create<WindowStore>()(
  devtools(
    immer((set, get) => {
      const find = (state: WindowStore, instanceId: string) => state.windows.find((w) => w.instanceId === instanceId);
      const toFront = (state: WindowStore, target: WindowInstance) => {
        target.isMinimized = false;
        if (topWindow(state.windows)?.instanceId === target.instanceId && target.zIndex > BASE_Z) return;
        state.maxZIndex += 1;
        target.zIndex = state.maxZIndex;
      };
      /** Changes one window; without a change the store stays as it is, so nothing renders again. */
      const change = (instanceId: string, fn: (target: WindowInstance, state: WindowStore) => void) =>
        set((state) => {
          const target = find(state, instanceId);
          if (target) fn(target, state);
        });

      return {
        windows: [],
        maxZIndex: BASE_Z,

        openWindow: (windowDef) => {
          const { windows } = get();

          // A window that shows a document (a file, or a file in a live collab
          // session) is one per document, so several files can be open at once
          // and opening the same one again just brings its window forward.
          // Launching an app without a document focuses its open window.
          const docKey = documentKey(windowDef);
          const existing = docKey
            ? windows.find(
                (w) => w.instanceId === windowDef.instanceId ||
                  (w.appId === windowDef.appId && documentKey(w) === docKey)
              )
            : windows.find((w) => w.appId === windowDef.appId && !w.isMinimized);
          if (existing) {
            // Focus instead of opening new
            change(existing.instanceId, (target, state) => toFront(state, target));
            return;
          }

          set((state) => {
            state.maxZIndex += 1;
            state.windows.push({ ...fitToScreen(windowDef), zIndex: state.maxZIndex });
          });
        },

        closeWindow: (instanceId) =>
          set((state) => {
            state.windows = state.windows.filter((w) => w.instanceId !== instanceId);
          }),

        focusWindow: (instanceId) => change(instanceId, (target, state) => toFront(state, target)),

        minimizeWindow: (instanceId) => change(instanceId, (target) => { target.isMinimized = true; }),

        restoreWindow: (instanceId) => change(instanceId, (target, state) => toFront(state, target)),

        // Position and size stay as they were while a window is maximized
        maximizeWindow: (instanceId) =>
          change(instanceId, (target, state) => {
            target.isMaximized = true;
            toFront(state, target);
          }),

        unmaximizeWindow: (instanceId) => change(instanceId, (target) => { target.isMaximized = false; }),

        moveWindow: (instanceId, x, y) =>
          change(instanceId, (target) => {
            if (target.isMaximized) return;
            target.x = Math.round(x);
            target.y = Math.round(y);
          }),

        resizeWindow: (instanceId, width, height, x, y) =>
          change(instanceId, (target) => {
            if (target.isMaximized) return;
            target.width = Math.round(width);
            target.height = Math.round(height);
            if (x !== undefined) target.x = Math.round(x);
            if (y !== undefined) target.y = Math.round(y);
            delete target.unsnapped;
          }),

        snapWindow: (instanceId, zone) =>
          change(instanceId, (target, state) => {
            if (zone === 'max') target.isMaximized = true;
            else {
              const area = workArea();
              target.unsnapped ??= { width: target.width, height: target.height };
              target.isMaximized = false;
              Object.assign(target, zoneRect(zone, area.width, area.height));
            }
            toFront(state, target);
          }),

        unsnapWindow: (instanceId) =>
          change(instanceId, (target) => {
            target.isMaximized = false;
            if (!target.unsnapped) return;
            Object.assign(target, target.unsnapped);
            delete target.unsnapped;
          }),

        minimizeAll: () =>
          set((state) => {
            for (const w of state.windows) w.isMinimized = true;
          }),

        updateAppState: (instanceId, appState) => change(instanceId, (target) => { target.appState = appState; }),

        updateTitle: (instanceId, title) => change(instanceId, (target) => { target.title = title; }),

        setWindows: (windows) =>
          set((state) => {
            state.windows = windows;
            state.maxZIndex = Math.max(BASE_Z, ...windows.map((w) => w.zIndex));
          }),
      };
    }),
    { name: 'window-store', enabled: process.env.NODE_ENV === 'development' }
  )
);
