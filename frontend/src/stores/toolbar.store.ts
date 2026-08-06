import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

import type { DrawingToolName } from '@/types/contract';

export const SWATCHES = [
  '#111827',
  '#EF4444',
  '#F59E0B',
  '#10B981',
  '#0EA5E9',
  '#4F46E5',
  '#EC4899',
  '#FFFFFF',
] as const;

export const BRUSH_SIZES = [2, 4, 8, 16, 32] as const;

interface ToolbarState {
  tool: DrawingToolName;
  color: string;
  brushSize: number;
  opacity: number;
  /** Alt/⌥ held with the eraser removes whole strokes instead of painting out. */
  objectEraserMode: boolean;
  /** Toolbar is collapsed to a compact bar on small screens. */
  isPanelOpen: boolean;

  setTool: (tool: DrawingToolName) => void;
  setColor: (color: string) => void;
  setBrushSize: (size: number) => void;
  setOpacity: (opacity: number) => void;
  setObjectEraserMode: (enabled: boolean) => void;
  togglePanel: () => void;
}

/**
 * Tool selection.
 *
 * Persisted because tool preferences are personal and stable — being dropped
 * back to a 4px black pencil after every refresh is a small, constant
 * annoyance. Deliberately holds no drawing *data*, only intent.
 */
export const useToolbarStore = create<ToolbarState>()(
  persist(
    (set) => ({
      tool: 'PENCIL',
      color: '#111827',
      brushSize: 4,
      opacity: 1,
      objectEraserMode: false,
      isPanelOpen: false,

      setTool: (tool) =>
        set((state) => ({
          tool,
          // The highlighter is only recognisable when it is translucent, so the
          // tool carries its own sensible opacity instead of relying on the
          // user to discover the slider.
          opacity: tool === 'HIGHLIGHTER' ? 0.35 : state.tool === 'HIGHLIGHTER' ? 1 : state.opacity,
          brushSize: tool === 'HIGHLIGHTER' ? Math.max(state.brushSize, 16) : state.brushSize,
        })),

      setColor: (color) => set({ color }),
      setBrushSize: (brushSize) => set({ brushSize }),
      setOpacity: (opacity) => set({ opacity }),
      setObjectEraserMode: (objectEraserMode) => set({ objectEraserMode }),
      togglePanel: () => set((state) => ({ isPanelOpen: !state.isPanelOpen })),
    }),
    {
      name: 'drawboard.toolbar',
      storage: createJSONStorage(() => localStorage),
      version: 1,
      partialize: (state) => ({
        tool: state.tool,
        color: state.color,
        brushSize: state.brushSize,
        opacity: state.opacity,
      }),
    },
  ),
);
