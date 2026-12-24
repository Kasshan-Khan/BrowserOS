import { v4 as uuidv4 } from 'uuid';
import { appRegistry } from '@/registry/app-registry';
import { useWindowStore } from '@/store/window.store';

/** Opens an app in a new window, or brings its open window forward. */
export function openApp(appId: string, appState: Record<string, unknown> = {}): void {
  const app = appRegistry.get(appId);
  if (!app) return;
  const store = useWindowStore.getState();
  const open = app.allowMultiple ? undefined : store.windows.find((w) => w.appId === appId);
  if (open) {
    if (Object.keys(appState).length > 0) store.updateAppState(open.instanceId, { ...open.appState, ...appState });
    return store.focusWindow(open.instanceId);
  }
  store.openWindow({
    instanceId: uuidv4(),
    appId,
    title: app.name,
    x: 110 + Math.random() * 90,
    y: 60 + Math.random() * 60,
    width: app.defaultSize.width,
    height: app.defaultSize.height,
    isMinimized: false,
    isMaximized: false,
    appState,
  });
}

/** Loads an app's code before it is needed, so its window opens at once. */
export const preloadApp = (appId: string): void => void appRegistry.get(appId)?.preload?.().catch(() => {});
