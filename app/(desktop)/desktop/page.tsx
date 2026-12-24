import { Desktop } from '@/components/desktop/Desktop';
import { getSession } from '@/lib/auth/session';
import { loadDesktop } from '@/lib/desktop-boot';

export default async function DesktopPage() {
  const session = await getSession(); // the layout redirects when there is none
  return <Desktop boot={session && (await loadDesktop(session.userId))} />;
}
