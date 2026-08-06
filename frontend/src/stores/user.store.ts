import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

import type { PublicUser } from '@/types/contract';

interface UserState {
  /** Server-assigned identity. `null` until the first successful join. */
  user: PublicUser | null;
  /** Identity token used for the socket handshake and REST calls. */
  accessToken: string | null;
  /** Name typed on the landing page, used before the server has replied. */
  preferredName: string;

  setUser: (user: PublicUser) => void;
  setAccessToken: (token: string | null) => void;
  setPreferredName: (name: string) => void;
  reset: () => void;
}

/**
 * Local identity.
 *
 * Persisted to `localStorage` on purpose: the stored `user.id` is what lets the
 * server recognise a returning participant, which in turn is what keeps their
 * strokes attributed to them and their undo history reachable after a refresh.
 * Lose it and the user silently becomes a stranger to their own drawings.
 */
export const useUserStore = create<UserState>()(
  persist(
    (set) => ({
      user: null,
      accessToken: null,
      preferredName: '',

      setUser: (user) => set({ user, preferredName: user.displayName }),
      setAccessToken: (accessToken) => set({ accessToken }),
      setPreferredName: (preferredName) => set({ preferredName }),
      reset: () => set({ user: null, accessToken: null }),
    }),
    {
      name: 'drawboard.identity',
      storage: createJSONStorage(() => localStorage),
      version: 1,
      // The token is short-lived and re-issued on demand; persisting only what
      // is needed keeps a stale credential from outliving its usefulness.
      partialize: (state) => ({
        user: state.user,
        preferredName: state.preferredName,
        accessToken: state.accessToken,
      }),
    },
  ),
);
