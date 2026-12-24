'use client';

import { useEffect, useRef } from 'react';
import type { Screen } from '@/lib/run/screen';

/** Shows a web page in a frame that has no access to this app (see /sandbox/preview.html). */
export function PagePreview({ html, screen }: { html: string; screen: Screen }) {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const target = frame.current?.contentWindow;
      if (!target || e.source !== target) return;
      if (e.data?.type === 'ready') target.postMessage({ type: 'show', html }, '*');
      if (e.data?.type === 'output') screen.write(String(e.data.text), e.data.stream === 'err' ? 'err' : 'out');
    };
    window.addEventListener('message', onMessage);
    // The frame starts loading after this effect, so its first message is not missed
    frame.current!.src = '/sandbox/preview.html';
    return () => window.removeEventListener('message', onMessage);
  }, [html, screen]);

  return (
    <iframe
      ref={frame}
      title="Page preview"
      sandbox="allow-scripts allow-forms allow-modals"
      className="flex-1 min-h-0 w-full border-0 bg-white"
    />
  );
}
