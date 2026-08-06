import type { CanvasEngine } from './canvas-engine';

/**
 * Module-scoped handle on the live canvas engine.
 *
 * The toolbar needs to call `zoomIn()`, the session hook needs to call
 * `addStroke()`, and both sit in different parts of the tree. Threading an
 * engine instance through props would mean passing a mutable object down five
 * levels and re-rendering everything below it whenever the canvas remounts.
 *
 * A registry keeps the imperative handle out of React entirely — the same
 * approach already used for the socket client. Exactly one board is mounted at
 * a time, so a single slot is sufficient.
 */
let engine: CanvasEngine | null = null;

export const setCanvasEngine = (next: CanvasEngine | null): void => {
  engine = next;
};

export const getCanvasEngine = (): CanvasEngine | null => engine;
