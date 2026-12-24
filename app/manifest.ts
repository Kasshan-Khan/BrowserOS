import type { MetadataRoute } from 'next';

/** Lets browsers install BrowserOS like an app, in a window of its own. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'BrowserOS',
    short_name: 'BrowserOS',
    description: 'A desktop in your browser: files, apps and friends',
    start_url: '/desktop',
    display: 'standalone',
    background_color: '#11111b',
    theme_color: '#11111b',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
