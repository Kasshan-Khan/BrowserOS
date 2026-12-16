import { create } from 'zustand';

/**
 * Real-time connection state, for the "Reconnecting…" indicator.
 * - idle: not connected and not trying (signed out, or refused by the server)
 * - connected: live
 * - reconnecting: connection lost, retrying in the background
 */
export type ConnectionStatus = 'idle' | 'connected' | 'reconnecting';

interface ConnectionState {
  status: ConnectionStatus;
  setStatus: (status: ConnectionStatus) => void;
}

export const useConnectionStore = create<ConnectionState>()((set) => ({
  status: 'idle',
  setStatus: (status) => set({ status }),
}));
