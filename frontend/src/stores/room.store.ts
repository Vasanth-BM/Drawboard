import { create } from 'zustand';

import type { PublicParticipant, PublicRoom } from '@/types/contract';

export interface RemoteCursor {
  userId: string;
  displayName: string;
  color: string;
  x: number;
  y: number;
  visible: boolean;
  updatedAt: number;
}

interface RoomState {
  room: PublicRoom | null;
  participants: PublicParticipant[];
  cursors: Record<string, RemoteCursor>;
  joinError: string | null;
  isJoining: boolean;
  closedReason: 'expired' | 'deleted' | null;

  setRoom: (room: PublicRoom) => void;
  setParticipants: (participants: PublicParticipant[]) => void;
  addParticipant: (participant: PublicParticipant) => void;
  removeParticipant: (userId: string) => void;
  setActiveCount: (count: number) => void;
  updateCursor: (cursor: RemoteCursor) => void;
  dropCursor: (userId: string) => void;
  pruneStaleCursors: (maxAgeMs?: number) => void;
  setJoining: (isJoining: boolean) => void;
  setJoinError: (message: string | null) => void;
  setClosed: (reason: 'expired' | 'deleted') => void;
  reset: () => void;
}

const initialState = {
  room: null,
  participants: [],
  cursors: {},
  joinError: null,
  isJoining: false,
  closedReason: null,
} satisfies Partial<RoomState>;

/**
 * Room membership and presence.
 *
 * Cursors live here rather than in the canvas store because they are presence
 * data, not drawing data: they are never persisted, never replayed, and are
 * rendered as a DOM overlay rather than onto the canvas — which keeps
 * high-frequency cursor traffic from triggering canvas repaints.
 */
export const useRoomStore = create<RoomState>()((set) => ({
  ...initialState,

  setRoom: (room) => set({ room }),

  setParticipants: (participants) => set({ participants }),

  addParticipant: (participant) =>
    set((state) => {
      // A reconnect re-announces an existing participant; replace rather than
      // append or the presence list grows a duplicate on every wifi hiccup.
      const others = state.participants.filter((p) => p.userId !== participant.userId);
      return { participants: [...others, participant] };
    }),

  removeParticipant: (userId) =>
    set((state) => {
      const { [userId]: _removed, ...cursors } = state.cursors;
      return {
        participants: state.participants.filter((p) => p.userId !== userId),
        cursors,
      };
    }),

  setActiveCount: (count) =>
    set((state) =>
      state.room ? { room: { ...state.room, activeParticipantCount: count } } : {},
    ),

  updateCursor: (cursor) =>
    set((state) => ({ cursors: { ...state.cursors, [cursor.userId]: cursor } })),

  dropCursor: (userId) =>
    set((state) => {
      const { [userId]: _removed, ...cursors } = state.cursors;
      return { cursors };
    }),

  /**
   * Drops cursors nobody has updated recently.
   *
   * A client that crashes never sends a "cursor hidden" event, so without this
   * its pointer would sit frozen on everyone else's board indefinitely.
   */
  pruneStaleCursors: (maxAgeMs = 15_000) =>
    set((state) => {
      const cutoff = Date.now() - maxAgeMs;
      const cursors = Object.fromEntries(
        Object.entries(state.cursors).filter(([, cursor]) => cursor.updatedAt >= cutoff),
      );
      return Object.keys(cursors).length === Object.keys(state.cursors).length ? {} : { cursors };
    }),

  setJoining: (isJoining) => set({ isJoining }),
  setJoinError: (joinError) => set({ joinError }),
  setClosed: (closedReason) => set({ closedReason }),
  reset: () => set(initialState),
}));
