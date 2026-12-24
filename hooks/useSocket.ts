'use client';

import { useEffect, useRef, useState } from 'react';
import { documentTitle, notifyFsChanged } from '@/lib/client/fs';
import { showToast } from '@/components/ui/Toast';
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
    registerGlobalHandlers(socketInstance);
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

/**
 * App-wide listeners (desktop, file system, invites). Registered once per
 * socket, when it is created: components that call useSocket() must not add
 * their own copies, or every event would be handled once per component and
 * the listeners would pile up as apps open and close.
 * Store actions are read with getState(), so nothing here depends on React.
 */
function registerGlobalHandlers(socket: Socket): void {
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
    useDesktopStore.getState().setWallpaper(wallpaper);
  });

  socket.on('desktop:layout_updated', ({ layout }: { layout: { wallpaper: string; iconLayout: Array<{ appId: string; x: number; y: number }>; taskbarApps: string[] } }) => {
    if (layout) {
      useDesktopStore.getState().setLayout(layout.wallpaper, layout.iconLayout ?? [], layout.taskbarApps ?? []);
    }
  });

  // File system sync events
  type FsNode = Parameters<ReturnType<typeof useFsStore.getState>['addNode']>[0];
  socket.on('fs:node_created', ({ node }: { node: FsNode }) => {
    if (node) useFsStore.getState().addNode(node);
    notifyFsChanged();
  });

  socket.on('fs:node_updated', ({ node }: { node: Partial<FsNode> & { id: string } }) => {
    if (node?.id) useFsStore.getState().updateNode(node.id, node);
    notifyFsChanged();
  });

  socket.on('fs:node_deleted', ({ nodeId }: { nodeId: string }) => {
    if (nodeId) useFsStore.getState().removeNode(nodeId);
    notifyFsChanged();
  });

  socket.on('fs:node_moved', ({ node }: { node: Partial<FsNode> & { id: string } }) => {
    if (node?.id) useFsStore.getState().updateNode(node.id, node);
    notifyFsChanged();
  });

  // Sharing
  socket.on('fs:shared', ({ name, from }: { name: string; from: string }) => {
    showToast({ type: 'info', message: `${from} shared "${name}" with you. It is in File Explorer, under Shared with me`, duration: 7000 });
    notifyFsChanged();
  });
  socket.on('fs:shares_changed', () => notifyFsChanged());

  socket.on('doc:commented', ({ name, from }: { name: string; from: string }) => {
    showToast({ type: 'info', message: `${from} commented on "${documentTitle(name)}"`, duration: 6000 });
  });

  // Signed out from another device: the login page drops the dead cookie
  socket.on('session:ended', () => {
    window.location.assign('/login?session_expired=1');
  });

  // Collab invites
  socket.on('collab:invite', (inviteData: any) => {
    const app = appRegistry.get('collab-editor');
    if (app) {
      useWindowStore.getState().openWindow({
        instanceId: `collab-${inviteData.sessionId}`, // one window per session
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
  socket.on('airdrop:request', () => {
    const app = appRegistry.get('airdrop');
    if (app) {
      useWindowStore.getState().openWindow({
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
}

/** The shared connection as state: components are rendered again once it exists. */
export function useLiveSocket(): Socket | null {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const [socket, setSocket] = useState<Socket | null>(null);
  useEffect(() => setSocket(isAuthenticated ? getSocket() : null), [isAuthenticated]);
  return socket;
}

export function useSocket() {
  const socketRef = useRef<Socket | null>(null);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  useEffect(() => {
    if (isAuthenticated) {
      socketRef.current = getSocket();
    } else {
      socketRef.current = null;
      if (socketInstance) {
        stopTracking?.();
        stopTracking = null;
        socketInstance.disconnect();
        socketInstance = null;
      }
    }
  }, [isAuthenticated]);

  return socketRef.current;
}
