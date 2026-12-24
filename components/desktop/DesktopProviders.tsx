'use client';

import { useEffect, useState } from 'react';
import { useAuthStore } from '@/store/auth.store';
import { registerBuiltinApps } from '@/registry';
import type { SessionPayload } from '@/types/auth';

registerBuiltinApps();

interface Props {
  session: SessionPayload;
  children: React.ReactNode;
}

const signIn = (session: SessionPayload) =>
  useAuthStore.getState().setUser({
    id: session.userId,
    email: session.email,
    username: session.username,
    displayName: session.displayName,
    role: session.role,
    avatarUrl: session.avatarUrl,
    guestUntil: session.guestUntil,
  });

export function DesktopProviders({ session, children }: Props) {
  // Before the first render, so nothing is shown twice. Only in the browser:
  // on the server the store would be shared by everyone.
  useState(() => { if (typeof window !== 'undefined') signIn(session); });
  useEffect(() => signIn(session), [session]);

  return <>{children}</>;
}
