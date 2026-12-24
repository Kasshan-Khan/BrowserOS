'use client';

import { topWindow, useWindowStore } from '@/store/window.store';
import { WindowFrame } from './WindowFrame';
import { appRegistry } from '@/registry/app-registry';

export function WindowManager() {
  const windows = useWindowStore((s) => s.windows);
  const topId = topWindow(windows)?.instanceId;

  return (
    <>
      {windows.map((win) => {
        const app = appRegistry.get(win.appId);
        return app ? <WindowFrame key={win.instanceId} window={win} app={app} isTop={win.instanceId === topId} /> : null;
      })}
    </>
  );
}
