'use client';

import { useEffect } from 'react';
import { usePresenceStore } from '@/store/presence.store';
import { useSocket } from './useSocket';

export { usePresenceStore };

// ─── Presence hook ────────────────────────────────────────────────────────────

export function usePresence() {
  const socket = useSocket();
  const { setOnline, setOffline, updatePresence } = usePresenceStore.getState();

  // Listen for presence socket events
  useEffect(() => {
    if (!socket) return;

    const onOnline = ({ userId }: { userId: string }) => {
      setOnline(userId);
    };

    const onOffline = ({ userId }: { userId: string }) => {
      setOffline(userId);
    };

    const onStatusChanged = ({ userId, status, statusText, currentApp }: {
      userId: string; status?: string; statusText?: string; currentApp?: string;
    }) => {
      setOnline(userId);
      updatePresence(userId, {
        ...(status && { status }),
        ...(statusText !== undefined && { statusText }),
        ...(currentApp !== undefined && { currentApp }),
      });
    };

    const onActivityChanged = ({ userId, currentApp }: { userId: string; currentApp: string | null }) => {
      updatePresence(userId, { currentApp });
    };

    socket.on('presence:online', onOnline);
    socket.on('presence:offline', onOffline);
    socket.on('presence:status_changed', onStatusChanged);
    socket.on('presence:activity_changed', onActivityChanged);

    return () => {
      socket.off('presence:online', onOnline);
      socket.off('presence:offline', onOffline);
      socket.off('presence:status_changed', onStatusChanged);
      socket.off('presence:activity_changed', onActivityChanged);
    };
  }, [socket, setOnline, setOffline, updatePresence]);
}
