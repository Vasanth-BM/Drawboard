import { create } from 'zustand';

interface CanvasState {
  /** Highest stroke sequence this client has seen — the resync cursor. */
  sequence: number;
  strokeCount: number;
  isReplaying: boolean;

  /** Ids of the local user's visible strokes, newest last. Drives `canUndo`. */
  ownVisibleStrokeIds: string[];
  /** Ids the local user has undone, newest last. Drives `canRedo`. */
  ownUndoneStrokeIds: string[];

  zoom: number;
  isPanning: boolean;
  isSpaceHeld: boolean;

  setSequence: (sequence: number) => void;
  setStrokeCount: (count: number) => void;
  setReplaying: (isReplaying: boolean) => void;

  registerOwnStroke: (strokeId: string) => void;
  registerOwnUndo: (strokeId: string) => void;
  registerOwnRedo: (strokeId: string) => void;
  forgetStroke: (strokeId: string) => void;
  clearHistory: () => void;

  setZoom: (zoom: number) => void;
  setPanning: (isPanning: boolean) => void;
  setSpaceHeld: (isSpaceHeld: boolean) => void;

  reset: () => void;
}

const initialState = {
  sequence: 0,
  strokeCount: 0,
  isReplaying: false,
  ownVisibleStrokeIds: [],
  ownUndoneStrokeIds: [],
  zoom: 1,
  isPanning: false,
  isSpaceHeld: false,
} satisfies Partial<CanvasState>;

/**
 * Canvas *state*, not canvas *contents*.
 *
 * The strokes themselves never enter this store. They live in `CanvasEngine`,
 * an imperative Fabric.js scene, because putting them in React state would mean
 * a re-render for every point of every stroke from every user — tens of
 * thousands per minute on a busy board. What lives here is only what the UI
 * chrome needs to render: counts, zoom level, and whether undo/redo are
 * available.
 *
 * The undo/redo stacks are tracked locally purely so the buttons can be
 * disabled correctly. The **server remains the authority**: it decides which
 * stroke an undo removes, and the client applies whatever it broadcasts.
 */
export const useCanvasStore = create<CanvasState>()((set) => ({
  ...initialState,

  setSequence: (sequence) =>
    // Never move the cursor backwards: events can arrive out of order, and a
    // regression here would make the next resync re-fetch strokes we already
    // have (or worse, skip some).
    set((state) => (sequence > state.sequence ? { sequence } : {})),

  setStrokeCount: (strokeCount) => set({ strokeCount }),
  setReplaying: (isReplaying) => set({ isReplaying }),

  registerOwnStroke: (strokeId) =>
    set((state) => ({
      ownVisibleStrokeIds: [...state.ownVisibleStrokeIds, strokeId],
      // New work invalidates the redo stack — mirrors the server's rule so the
      // button state matches what the server would actually do.
      ownUndoneStrokeIds: [],
    })),

  registerOwnUndo: (strokeId) =>
    set((state) => ({
      ownVisibleStrokeIds: state.ownVisibleStrokeIds.filter((id) => id !== strokeId),
      ownUndoneStrokeIds: [...state.ownUndoneStrokeIds, strokeId],
    })),

  registerOwnRedo: (strokeId) =>
    set((state) => ({
      ownUndoneStrokeIds: state.ownUndoneStrokeIds.filter((id) => id !== strokeId),
      ownVisibleStrokeIds: [...state.ownVisibleStrokeIds, strokeId],
    })),

  /** Removes a stroke from both stacks (erased by anyone, or board cleared). */
  forgetStroke: (strokeId) =>
    set((state) => ({
      ownVisibleStrokeIds: state.ownVisibleStrokeIds.filter((id) => id !== strokeId),
      ownUndoneStrokeIds: state.ownUndoneStrokeIds.filter((id) => id !== strokeId),
    })),

  clearHistory: () => set({ ownVisibleStrokeIds: [], ownUndoneStrokeIds: [] }),

  setZoom: (zoom) => set({ zoom }),
  setPanning: (isPanning) => set({ isPanning }),
  setSpaceHeld: (isSpaceHeld) => set({ isSpaceHeld }),

  reset: () => set(initialState),
}));

export const selectCanUndo = (state: CanvasState): boolean => state.ownVisibleStrokeIds.length > 0;
export const selectCanRedo = (state: CanvasState): boolean => state.ownUndoneStrokeIds.length > 0;
