// Keeps the desktop on the server up to date: icons, taskbar, wallpaper and
// open windows. Only what really changed is sent. Comparing with what the
// server already has matters: a change made on another device arrives here as
// an event, and sending it back would go round in circles forever.

import { useDesktopStore } from '@/store/desktop.store';
import { useWindowStore, type WindowInstance } from '@/store/window.store';
import type { DesktopLayoutData } from '@/types/desktop';

const LAYOUT_DELAY_MS = 1500;
const WINDOWS_DELAY_MS = 2000;
// Browsers allow this much for a request that outlives the page
const KEEPALIVE_BYTES = 60_000;

/** Names this tab, so that it can ignore the echo of its own changes. */
let tabId: string | undefined;
const getTabId = () => (tabId ??= crypto.randomUUID());

type Saved = Record<keyof DesktopLayoutData, string>;
let savedLayout: Saved | null = null;
let savedWindows: string | null = null;

function currentLayout(): DesktopLayoutData {
  const { wallpaper, icons, taskbarApps } = useDesktopStore.getState();
  return { wallpaper, iconLayout: icons, taskbarApps };
}

const asSaved = (l: DesktopLayoutData): Saved => ({
  wallpaper: l.wallpaper,
  iconLayout: JSON.stringify(l.iconLayout),
  taskbarApps: JSON.stringify(l.taskbarApps),
});

/** What is stored of a window. The text of a file is not: it is in the file. */
function windowData({ unsnapped: _size, appState, ...w }: WindowInstance) {
  const { content: _content, ...rest } = appState;
  return { ...w, appState: appState.fileId ? rest : appState };
}

const currentWindows = () => JSON.stringify(useWindowStore.getState().windows.map(windowData));

/** Shows the layout the server has. */
export function applyLayout(layout: Partial<DesktopLayoutData>, from?: string): void {
  if (from && from === tabId) return;
  const now = currentLayout();
  const next = { wallpaper: layout.wallpaper ?? now.wallpaper, iconLayout: layout.iconLayout ?? now.iconLayout, taskbarApps: layout.taskbarApps ?? now.taskbarApps };
  savedLayout = { ...(savedLayout ?? asSaved(now)), ...pick(asSaved(next), Object.keys(layout) as Array<keyof Saved>) };
  useDesktopStore.getState().setLayout(next.wallpaper, next.iconLayout, next.taskbarApps);
}

/** Shows the windows that were open last time. */
export function applyWindows(windows: WindowInstance[]): void {
  useWindowStore.getState().setWindows(windows);
  savedWindows = currentWindows();
}

const pick = <T extends object, K extends keyof T>(from: T, keys: K[]) =>
  Object.fromEntries(keys.filter((k) => k in from).map((k) => [k, from[k]])) as Pick<T, K>;

async function put(url: string, body: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body,
      keepalive: body.length < KEEPALIVE_BYTES,
    });
    return res.ok;
  } catch {
    return false; // offline: tried again with the next change
  }
}

export async function saveLayout(): Promise<boolean> {
  const layout = currentLayout();
  const now = asSaved(layout);
  const before = savedLayout;
  const changed = (Object.keys(now) as Array<keyof Saved>).filter((k) => now[k] !== before?.[k]);
  if (changed.length === 0) return true;
  savedLayout = now;
  if (await put('/api/desktop/layout', JSON.stringify({ ...pick(layout, changed), from: getTabId() }))) return true;
  if (savedLayout === now) savedLayout = before;
  return false;
}

async function saveWindows(): Promise<void> {
  const now = currentWindows();
  const before = savedWindows;
  if (now === before) return;
  savedWindows = now;
  if (!(await put('/api/desktop/windows', `{"windows":${now}}`)) && savedWindows === now) savedWindows = before;
}

/** Saves changes a moment after they are made, and at once when the page is left. */
export function startDesktopSync(): () => void {
  let layoutTimer: ReturnType<typeof setTimeout> | undefined;
  let windowsTimer: ReturnType<typeof setTimeout> | undefined;
  savedLayout ??= asSaved(currentLayout());
  savedWindows ??= currentWindows();

  const stopLayout = useDesktopStore.subscribe((s, p) => {
    if (s.icons === p.icons && s.taskbarApps === p.taskbarApps && s.wallpaper === p.wallpaper) return;
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(saveLayout, LAYOUT_DELAY_MS);
  });
  const stopWindows = useWindowStore.subscribe((s, p) => {
    if (s.windows === p.windows) return;
    clearTimeout(windowsTimer);
    windowsTimer = setTimeout(saveWindows, WINDOWS_DELAY_MS);
  });
  const flush = () => {
    if (document.visibilityState !== 'hidden') return;
    clearTimeout(layoutTimer);
    clearTimeout(windowsTimer);
    void saveLayout();
    void saveWindows();
  };
  document.addEventListener('visibilitychange', flush);

  return () => {
    stopLayout();
    stopWindows();
    document.removeEventListener('visibilitychange', flush);
    clearTimeout(layoutTimer);
    clearTimeout(windowsTimer);
  };
}
