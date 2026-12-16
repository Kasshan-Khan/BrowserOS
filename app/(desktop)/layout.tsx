import { getSession } from '@/lib/auth/session';
import { redirect } from 'next/navigation';
import { DesktopProviders } from '@/components/desktop/DesktopProviders';
import type { SessionPayload } from '@/types/auth';

export default async function DesktopLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();

  if (!session) {
    // The flag tells middleware to clear the stale cookie; otherwise it would
    // bounce the user straight back here (redirect loop).
    redirect('/login?session_expired=1');
  }

  return (
    <DesktopProviders session={session}>
      {children}
    </DesktopProviders>
  );
}
