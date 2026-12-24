import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'BrowserOS',
  description: 'A desktop in your browser: files, apps and friends',
  // The icons are app/icon.svg and app/apple-icon.png
  appleWebApp: { capable: true, title: 'BrowserOS', statusBarStyle: 'black' },
};

export const viewport: Viewport = { themeColor: '#11111b' };

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
