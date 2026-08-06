import { create } from 'zustand';

import type { ConnectionState } from '@/services/socket.client';

interface SocketState {
  status: ConnectionState;
  detail: string | null;
  socketId: string | null;
  latencyMs: number | null;
  /** Bumped on every successful reconnect — subscribers use it to trigger a resync. */
  reconnectCount: number;
  lastError: string | null;

  setStatus: (status: ConnectionState, detail?: string) => void;
  setSocketId: (socketId: string | null) => void;
  setLatency: (latencyMs: number) => void;
  registerReconnect: () => void;
  setError: (message: string | null) => void;
  reset: () => void;
}

/**
 * Transport health.
 *
 * Kept apart from room and canvas state so that a flapping connection re-renders
 * only the status indicator — not the participant list, and certainly not the
 * canvas. On a board being actively drawn on, that separation is the difference
 * between a smooth 60 fps and visible stutter every time the socket blips.
 */
export const useSocketStore = create<SocketState>()((set) => ({
  status: 'idle',
  detail: null,
  socketId: null,
  latencyMs: null,
  reconnectCount: 0,
  lastError: null,

  setStatus: (status, detail) => set({ status, detail: detail ?? null }),
  setSocketId: (socketId) => set({ socketId }),
  setLatency: (latencyMs) => set({ latencyMs }),
  registerReconnect: () => set((state) => ({ reconnectCount: state.reconnectCount + 1 })),
  setError: (lastError) => set({ lastError }),
  reset: () =>
    set({
      status: 'idle',
      detail: null,
      socketId: null,
      latencyMs: null,
      reconnectCount: 0,
      lastError: null,
    }),
}));

/** Selector: is the board currently usable? */
export const selectIsLive = (state: SocketState): boolean => state.status === 'connected';
