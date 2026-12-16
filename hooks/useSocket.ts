'use client';

import { useEffect, useRef, useCallback } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useDesktopStore } from '@/store/desktop.store';
import { useFsStore } from '@/store/fs.store';
import { useWindowStore } from '@/store/window.store';
import { appRegistry } from '@/registry/app-registry';
import { useAuthStore } from '@/store/auth.store';
import { useConnectionStore } from '@/store/connection.store';

// Singleton socket instance
let socketInstance: Socket | null = null;
let stopTracking: (() => void) | null = null;

function getSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io(process.env.NEXT_PUBLIC_SOCKET_URL ?? '', {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      // Never give up after a lost connection (e.g. a redeploy or a network
      // drop). Waits grow 1s, 2s, 4s… up to 30s, randomised so that clients
      // do not all reconnect at the same moment after an outage.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30_000,
      randomizationFactor: 0.5,
    });
    stopTracking = trackConnection(socketInstance);
  }
  return socketInstance;
}

/**
 * Keeps the connection store up to date, and retries at once (instead of
 * waiting out the backoff) when the network comes back or the tab is shown.
 */
function trackConnection(socket: Socket): () => void {
  const setStatus = useConnectionStore.getState().setStatus;

  const onConnect = () => setStatus('connected');
  // Disconnecting on purpose (sign out) is not an outage
  const onDisconnect = (reason: Socket.DisconnectReason) =>
    setStatus(reason === 'io client disconnect' || !socket.active ? 'idle' : 'reconnecting');
  // `active` is false when the server refused us (e.g. session ended): the
  // client will not retry, so there is nothing to wait for
  const onConnectError = () => setStatus(socket.active ? 'reconnecting' : 'idle');

  const retryNow = () => {
    if (socket.connected || !socket.active || document.visibilityState === 'hidden') return;
    // Close the waiting attempt and open a new one right away; this also
    // resets the backoff so a failed retry starts again from 1s.
    // (Not connected, so this fires no disconnect event; app listeners stay.)
    socket.disconnect().connect();
  };

  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);
  socket.on('connect_error', onConnectError);
  window.addEventListener('online', retryNow);
  document.addEventListener('visibilitychange', retryNow);

  return () => {
    socket.off('connect', onConnect);
    socket.off('disconnect', onDisconnect);
    socket.off('connect_error', onConnectError);
    window.removeEventListener('online', retryNow);
    document.removeEventListener('visibilitychange', retryNow);
    setStatus('idle');
  };
}

export function useSocket() {
  const socketRef = useRef<Socket | null>(null);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { setWallpaper, setLayout } = useDesktopStore();
  const { addNode, updateNode, removeNode } = useFsStore();
  const openWindow = useWindowStore((s) => s.openWindow);

  const connect = useCallback(() => {
    if (socketRef.current?.connected) return;

    const socket = getSocket();
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('[Socket.IO] Connected:', socket.id);
    });

    socket.on('connect_error', (err) => {
      console.warn('[Socket.IO] Connection error:', err.message);
    });

    socket.on('disconnect', (reason) => {
      console.log('[Socket.IO] Disconnected:', reason);
    });

    // Desktop sync events
    socket.on('desktop:wallpaper_changed', ({ wallpaper }: { wallpaper: string }) => {
      setWallpaper(wallpaper);
    });

    socket.on('desktop:layout_updated', ({ layout }: { layout: { wallpaper: string; iconLayout: Array<{ appId: string; x: number; y: number }>; taskbarApps: string[] } }) => {
      if (layout) {
        setLayout(layout.wallpaper, layout.iconLayout ?? [], layout.taskbarApps ?? []);
      }
    });

    // File system sync events
    socket.on('fs:node_created', ({ node }: { node: Parameters<typeof addNode>[0] }) => {
      if (node) addNode(node);
    });

    socket.on('fs:node_updated', ({ node }: { node: Parameters<typeof updateNode>[1] & { id: string } }) => {
      if (node?.id) updateNode(node.id, node);
    });

    socket.on('fs:node_deleted', ({ nodeId }: { nodeId: string }) => {
      if (nodeId) removeNode(nodeId);
    });

    socket.on('fs:node_moved', ({ node }: { node: Parameters<typeof updateNode>[1] & { id: string } }) => {
      if (node?.id) updateNode(node.id, node);
    });

    // Collab invites
    socket.on('collab:invite', (inviteData: any) => {
      const app = appRegistry.get('collab-editor');
      if (app) {
        openWindow({
          instanceId: `collab-${inviteData.fileId}`,
          appId: 'collab-editor',
          title: inviteData.fileName,
          x: Math.round(window.innerWidth / 2 - app.defaultSize.width / 2),
          y: Math.round(window.innerHeight / 2 - app.defaultSize.height / 2),
          width: app.defaultSize.width,
          height: app.defaultSize.height,
          isMinimized: false,
          isMaximized: false,
          appState: {
            fileId: inviteData.fileId,
            fileName: inviteData.fileName,
            collabSession: inviteData, // pass the whole session object
          },
        });
      }
    });

    // AirDrop requests
    socket.on('airdrop:request', (data: any) => {
      const app = appRegistry.get('airdrop');
      if (app) {
        openWindow({
          instanceId: 'airdrop-main',
          appId: 'airdrop',
          title: app.name,
          x: Math.round(window.innerWidth / 2 - app.defaultSize.width / 2),
          y: Math.round(window.innerHeight / 2 - app.defaultSize.height / 2),
          width: app.defaultSize.width,
          height: app.defaultSize.height,
          isMinimized: false,
          isMaximized: false,
          appState: {},
        });
      }
    });
  }, [setWallpaper, setLayout, addNode, updateNode, removeNode, openWindow]);

  useEffect(() => {
    if (isAuthenticated) {
      connect();
    } else if (socketInstance) {
      stopTracking?.();
      stopTracking = null;
      socketInstance.disconnect();
      socketInstance = null;
    }
  }, [isAuthenticated, connect]);

  return socketRef.current;
}
