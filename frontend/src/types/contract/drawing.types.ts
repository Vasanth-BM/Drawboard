/**
 * AUTO-GENERATED — DO NOT EDIT.
 *
 * Mirrored from backend/src/shared/types by scripts/sync-contract.mjs.
 * Change the backend copy and re-run `npm run sync:contract` from the repo root.
 */

/**
 * Drawing domain primitives shared by the REST layer, the WebSocket gateway and
 * the browser client.
 *
 * The golden rule of this application: **only vector drawing events cross the
 * wire — never rasterised canvas data**. A stroke is a tool + style + an ordered
 * list of points in board (world) coordinates, which makes it resolution
 * independent, cheap to transmit and replayable in any order-preserving way.
 */

export const DRAWING_TOOLS = ['PENCIL', 'ERASER', 'HIGHLIGHTER'] as const;
export type DrawingToolName = (typeof DRAWING_TOOLS)[number];

/** A single sampled input point in board coordinates. */
export interface StrokePointData {
  /** World X coordinate (independent of zoom / pan). */
  x: number;
  /** World Y coordinate (independent of zoom / pan). */
  y: number;
  /** Normalised pressure 0..1. Defaults to 0.5 for devices without pressure. */
  p?: number;
}

/** Style envelope for a stroke — everything needed to render it. */
export interface StrokeStyle {
  tool: DrawingToolName;
  /** Hex colour, `#RGB`, `#RRGGBB` or `#RRGGBBAA`. */
  color: string;
  brushSize: number;
  opacity: number;
}

/**
 * Style as it arrives *from* a client.
 *
 * `opacity` is optional inbound (the server applies the default) but always
 * present outbound, so stored and broadcast strokes are never ambiguous. Two
 * types rather than one optional field keeps that asymmetry checked by the
 * compiler instead of relying on every call site to remember it.
 */
export interface StrokeStyleInput extends Omit<StrokeStyle, 'opacity'> {
  opacity?: number;
}

/** Wire/storage representation of a completed stroke. */
export interface SerializedStroke extends StrokeStyle {
  id: string;
  roomId: string;
  userId: string;
  /** Monotonic per-room ordering key. */
  sequence: number;
  points: StrokePointData[];
  createdAt: string;
}

/** Axis aligned bounding box of a stroke, used for culling and hit tests. */
export interface StrokeBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const isDrawingTool = (value: unknown): value is DrawingToolName =>
  typeof value === 'string' && (DRAWING_TOOLS as readonly string[]).includes(value);
