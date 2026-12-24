import { ScreenClock } from '@/components/auth/ScreenClock';

// The sign-in screen of the system: a wallpaper with the time, and a panel with
// the form. On phones the wallpaper is a strip above the form.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-screen">
      <main className="auth-panel">
        <p className="auth-brand">
          <svg viewBox="0 0 32 32" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="2.5" y="4.5" width="27" height="23" rx="3" />
            <path d="M2.5 11h27M8 17l4 3.2L8 23.4M15.5 23.4H22" />
          </svg>
          BrowserOS
        </p>
        {children}
      </main>
      <div className="auth-view">
        <picture>
          <source media="(min-width: 900px)" srcSet="/wallpapers/ridges.webp" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/wallpapers/ridges-small.webp" alt="" fetchPriority="high" />
        </picture>
        <ScreenClock />
      </div>
    </div>
  );
}
