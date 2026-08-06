import { Canvas, Path, Point, type TPointerEventInfo } from 'fabric';

import type { DrawingToolName, SerializedStroke, StrokePointData } from '@/types/contract';
import { buildSmoothPath, distanceToSegmentSquared, shouldSamplePoint, traceSmoothPath } from '@/utils/stroke-path';

export interface StrokeStyleInput {
  tool: DrawingToolName;
  color: string;
  brushSize: number;
  opacity: number;
}

/** A stroke currently being drawn, by anyone. Rendered on the overlay layer. */
interface LiveStroke extends StrokeStyleInput {
  strokeId: string;
  userId: string;
  points: StrokePointData[];
}

export interface EngineCallbacks {
  onStrokeStart: (strokeId: string, point: StrokePointData, style: StrokeStyleInput) => void;
  onStrokePoints: (strokeId: string, points: StrokePointData[]) => void;
  onStrokeEnd: (strokeId: string, points: StrokePointData[], style: StrokeStyleInput) => void;
  onEraseStrokes: (strokeIds: string[]) => void;
  onPointerMove: (point: StrokePointData) => void;
  onPointerLeave: () => void;
  onZoomChange: (zoom: number) => void;
}

export interface EngineOptions {
  getStyle: () => StrokeStyleInput;
  /** True when the eraser should remove whole strokes rather than paint out. */
  isObjectEraser: () => boolean;
  /** Blocks input while replaying history or while disconnected. */
  isInteractive: () => boolean;
  callbacks: EngineCallbacks;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 8;

/**
 * The Fabric.js rendering engine.
 *
 * Deliberately outside React. A busy board produces thousands of geometry
 * updates a minute; routing those through component state would mean thousands
 * of reconciliations for pixels React cannot draw anyway. React owns the
 * chrome, this owns the canvas, and they meet through a thin store.
 *
 * Two layers, for two very different lifetimes:
 *
 *  * **Committed strokes** become `fabric.Path` objects on the main canvas.
 *    They are hit-testable, transform with the viewport for free, and only
 *    change when a stroke is added or removed.
 *  * **In-flight strokes** (local *and* remote) are painted directly onto
 *    Fabric's `contextTop` overlay every animation frame. Rebuilding a `Path`
 *    object per pointer sample would allocate and re-parse the path data at
 *    ~60 Hz per drawing user; painting raw 2D commands costs nothing and is
 *    exactly how Fabric's own brushes work.
 */
export class CanvasEngine {
  private canvas: Canvas;
  private readonly options: EngineOptions;

  /** Committed strokes, by stroke id. */
  private readonly objects = new Map<string, Path>();
  /** Geometry retained for hit testing without reading back from Fabric. */
  private readonly geometry = new Map<string, StrokePointData[]>();
  /** In-flight strokes, by stroke id — mine and everyone else's. */
  private readonly live = new Map<string, LiveStroke>();

  private activeStrokeId: string | null = null;
  private pendingPoints: StrokePointData[] = [];
  private erasedThisDrag = new Set<string>();

  private isPanning = false;
  private isSpaceHeld = false;
  private lastPanPoint: { x: number; y: number } | null = null;

  private frameHandle: number | null = null;
  private sceneDirty = false;
  private overlayDirty = false;
  private disposed = false;

  private pinchStartDistance = 0;
  private pinchStartZoom = 1;

  constructor(element: HTMLCanvasElement, options: EngineOptions) {
    this.options = options;

    this.canvas = new Canvas(element, {
      // Every interaction is drawing, panning or erasing — object selection
      // would only steal pointer events and show handles nobody asked for.
      selection: false,
      isDrawingMode: false,
      preserveObjectStacking: true,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
      // Skips per-object hit testing on every mouse move. Erasing does its own
      // geometric hit test, which is both cheaper and more accurate for lines.
      skipTargetFind: true,
      fireRightClick: true,
      stopContextMenu: true,
      backgroundColor: 'transparent',
    });

    this.registerPointerHandlers();
    this.registerViewportHandlers();
    this.startRenderLoop();
  }

  // -------------------------------------------------------------------------
  // Sizing
  // -------------------------------------------------------------------------

  resize(width: number, height: number): void {
    if (this.disposed) return;
    this.canvas.setDimensions({ width, height });
    this.requestRender();
  }

  // -------------------------------------------------------------------------
  // Committed strokes
  // -------------------------------------------------------------------------

  /**
   * Adds a committed stroke.
   *
   * Idempotent by stroke id: the same stroke can legitimately arrive twice —
   * once from the live broadcast, once from a resync — and adding it twice
   * would double its opacity and leak an object.
   */
  addStroke(stroke: SerializedStroke): void {
    if (this.disposed || this.objects.has(stroke.id)) return;

    const path = this.createPath(stroke.points, {
      tool: stroke.tool,
      color: stroke.color,
      brushSize: stroke.brushSize,
      opacity: stroke.opacity,
    });

    if (!path) return;

    this.objects.set(stroke.id, path);
    this.geometry.set(stroke.id, stroke.points);
    this.canvas.add(path);
    this.requestRender();
  }

  /** Bulk load used for the initial replay — one render for the whole board. */
  addStrokes(strokes: SerializedStroke[]): void {
    if (this.disposed) return;

    for (const stroke of strokes) {
      if (this.objects.has(stroke.id)) continue;

      const path = this.createPath(stroke.points, {
        tool: stroke.tool,
        color: stroke.color,
        brushSize: stroke.brushSize,
        opacity: stroke.opacity,
      });

      if (!path) continue;

      this.objects.set(stroke.id, path);
      this.geometry.set(stroke.id, stroke.points);
      this.canvas.add(path);
    }

    this.requestRender();
  }

  removeStroke(strokeId: string): void {
    const path = this.objects.get(strokeId);
    if (!path) return;

    this.canvas.remove(path);
    this.objects.delete(strokeId);
    this.geometry.delete(strokeId);
    this.requestRender();
  }

  removeStrokes(strokeIds: string[]): void {
    let removed = false;

    for (const strokeId of strokeIds) {
      const path = this.objects.get(strokeId);
      if (!path) continue;

      this.canvas.remove(path);
      this.objects.delete(strokeId);
      this.geometry.delete(strokeId);
      removed = true;
    }

    if (removed) this.requestRender();
  }

  clear(): void {
    this.canvas.remove(...this.objects.values());
    this.objects.clear();
    this.geometry.clear();
    this.live.clear();
    this.activeStrokeId = null;
    this.pendingPoints = [];
    this.requestRender();
    this.requestOverlayRender();
  }

  get strokeCount(): number {
    return this.objects.size;
  }

  hasStroke(strokeId: string): boolean {
    return this.objects.has(strokeId);
  }

  private createPath(points: StrokePointData[], style: StrokeStyleInput): Path | null {
    const data = buildSmoothPath(points);
    if (!data) return null;

    return new Path(data, {
      stroke: style.color,
      strokeWidth: style.brushSize,
      opacity: style.opacity,
      fill: undefined,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      // A pixel eraser is just a stroke that subtracts. Modelling it as a
      // composite operation rather than a special case means it persists,
      // replays, undoes and redoes through exactly the same machinery as ink.
      globalCompositeOperation: style.tool === 'ERASER' ? 'destination-out' : 'source-over',
      selectable: false,
      evented: false,
      objectCaching: true,
      hoverCursor: 'default',
    });
  }

  // -------------------------------------------------------------------------
  // In-flight strokes
  // -------------------------------------------------------------------------

  /** Begins rendering a peer's stroke as it is drawn. */
  beginRemoteStroke(
    strokeId: string,
    userId: string,
    point: StrokePointData,
    style: StrokeStyleInput,
  ): void {
    this.live.set(strokeId, { strokeId, userId, points: [point], ...style });
    this.requestOverlayRender();
  }

  appendRemoteStroke(strokeId: string, points: StrokePointData[]): void {
    const stroke = this.live.get(strokeId);
    if (!stroke) return;

    stroke.points.push(...points);
    this.requestOverlayRender();
  }

  /**
   * Ends a peer's stroke.
   *
   * The `draw-end` broadcast carries no geometry — peers already streamed it —
   * so the overlay's accumulated points are promoted into a committed object.
   * Returns false when the stroke was never seen (a client that joined
   * mid-stroke), which tells the caller to request a resync instead.
   */
  commitRemoteStroke(strokeId: string): boolean {
    const stroke = this.live.get(strokeId);
    if (!stroke) return false;

    this.live.delete(strokeId);

    const path = this.createPath(stroke.points, stroke);
    if (path) {
      this.objects.set(strokeId, path);
      this.geometry.set(strokeId, stroke.points);
      this.canvas.add(path);
      this.requestRender();
    }

    this.requestOverlayRender();
    return true;
  }

  /** Drops an in-flight stroke without committing it (author disconnected). */
  cancelRemoteStroke(strokeId: string): void {
    if (this.live.delete(strokeId)) this.requestOverlayRender();
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  private registerPointerHandlers(): void {
    this.canvas.on('mouse:down', (event) => this.handlePointerDown(event));
    this.canvas.on('mouse:move', (event) => this.handlePointerMove(event));
    this.canvas.on('mouse:up', () => this.handlePointerUp());
    this.canvas.on('mouse:out', () => this.options.callbacks.onPointerLeave());
  }

  private handlePointerDown(event: TPointerEventInfo): void {
    const native = event.e;

    // Middle mouse, or space held, pans instead of drawing — the convention
    // every canvas tool shares, and the only pan gesture available to a mouse
    // user who is mid-stroke.
    const isMiddleClick = 'button' in native && native.button === 1;
    if (isMiddleClick || this.isSpaceHeld) {
      this.beginPan(event.viewportPoint);
      return;
    }

    if (!this.options.isInteractive()) return;

    const style = this.options.getStyle();
    const point = this.toStrokePoint(event);

    if (style.tool === 'ERASER' && this.options.isObjectEraser()) {
      this.erasedThisDrag.clear();
      this.activeStrokeId = 'object-eraser';
      this.eraseAt(point, style.brushSize);
      return;
    }

    const strokeId = crypto.randomUUID();
    this.activeStrokeId = strokeId;
    this.pendingPoints = [];

    this.live.set(strokeId, { strokeId, userId: 'self', points: [point], ...style });
    this.options.callbacks.onStrokeStart(strokeId, point, style);
    this.requestOverlayRender();
  }

  private handlePointerMove(event: TPointerEventInfo): void {
    if (this.isPanning) {
      this.continuePan(event.viewportPoint);
      return;
    }

    const point = this.toStrokePoint(event);
    this.options.callbacks.onPointerMove(point);

    if (!this.activeStrokeId) return;

    if (this.activeStrokeId === 'object-eraser') {
      this.eraseAt(point, this.options.getStyle().brushSize);
      return;
    }

    const stroke = this.live.get(this.activeStrokeId);
    if (!stroke) return;

    // Drop samples that have barely moved: they add payload and make the
    // smoothing curve wobble without changing what the user sees.
    if (!shouldSamplePoint(stroke.points[stroke.points.length - 1], point)) return;

    stroke.points.push(point);
    this.pendingPoints.push(point);
    this.requestOverlayRender();
  }

  private handlePointerUp(): void {
    if (this.isPanning) {
      this.endPan();
      return;
    }

    const strokeId = this.activeStrokeId;
    if (!strokeId) return;

    this.activeStrokeId = null;

    if (strokeId === 'object-eraser') {
      const erased = [...this.erasedThisDrag];
      this.erasedThisDrag.clear();
      if (erased.length > 0) this.options.callbacks.onEraseStrokes(erased);
      return;
    }

    const stroke = this.live.get(strokeId);
    if (!stroke) return;

    // Flush anything the frame batcher had not yet sent, or the peer's copy of
    // the stroke would be missing its final segment.
    if (this.pendingPoints.length > 0) {
      this.options.callbacks.onStrokePoints(strokeId, this.pendingPoints);
      this.pendingPoints = [];
    }

    this.live.delete(strokeId);

    // Promote to a committed object immediately rather than waiting for the
    // server: the author must never see their own ink disappear and reappear.
    // The id is client-generated, so the server's copy will reconcile silently.
    const path = this.createPath(stroke.points, stroke);
    if (path) {
      this.objects.set(strokeId, path);
      this.geometry.set(strokeId, stroke.points);
      this.canvas.add(path);
      this.requestRender();
    }

    this.options.callbacks.onStrokeEnd(strokeId, stroke.points, {
      tool: stroke.tool,
      color: stroke.color,
      brushSize: stroke.brushSize,
      opacity: stroke.opacity,
    });

    this.requestOverlayRender();
  }

  /** Flushes buffered points. Called once per animation frame by the bridge. */
  flushPendingPoints(): void {
    if (!this.activeStrokeId || this.activeStrokeId === 'object-eraser') return;
    if (this.pendingPoints.length === 0) return;

    const points = this.pendingPoints;
    this.pendingPoints = [];
    this.options.callbacks.onStrokePoints(this.activeStrokeId, points);
  }

  private toStrokePoint(event: TPointerEventInfo): StrokePointData {
    // `scenePoint` is board space — unaffected by zoom and pan, which is what
    // every other client needs in order to reproduce the stroke identically.
    const scene = event.scenePoint;
    const native = event.e as PointerEvent;
    const pressure = typeof native.pressure === 'number' && native.pressure > 0 ? native.pressure : 0.5;

    return {
      x: Math.round(scene.x * 100) / 100,
      y: Math.round(scene.y * 100) / 100,
      p: Math.round(pressure * 1000) / 1000,
    };
  }

  // -------------------------------------------------------------------------
  // Object eraser
  // -------------------------------------------------------------------------

  /**
   * Removes whole strokes intersecting the eraser tip.
   *
   * Tests distance to each stroke *segment* rather than to its sample points,
   * so a long straight line is erasable anywhere along it — a point-only test
   * would leave gaps wherever the samples happened to be far apart.
   */
  private eraseAt(point: StrokePointData, radius: number): void {
    const threshold = Math.max(radius, 8);
    const thresholdSquared = threshold * threshold;
    const hits: string[] = [];

    for (const [strokeId, points] of this.geometry) {
      if (this.erasedThisDrag.has(strokeId)) continue;

      let hit = false;

      if (points.length === 1) {
        hit = (points[0].x - point.x) ** 2 + (points[0].y - point.y) ** 2 <= thresholdSquared;
      } else {
        for (let i = 0; i < points.length - 1; i += 1) {
          if (distanceToSegmentSquared(point, points[i], points[i + 1]) <= thresholdSquared) {
            hit = true;
            break;
          }
        }
      }

      if (hit) hits.push(strokeId);
    }

    if (hits.length === 0) return;

    for (const strokeId of hits) this.erasedThisDrag.add(strokeId);

    // Removed optimistically; the server confirms with an `erase` broadcast.
    this.removeStrokes(hits);
  }

  // -------------------------------------------------------------------------
  // Viewport (zoom + pan)
  // -------------------------------------------------------------------------

  private registerViewportHandlers(): void {
    this.canvas.on('mouse:wheel', (event) => {
      const wheel = event.e;
      wheel.preventDefault();
      wheel.stopPropagation();

      // Trackpads report two-finger scroll as a wheel event; ⌘/Ctrl+wheel and
      // pinch both arrive with ctrlKey set. Plain wheel pans, modified zooms —
      // matching what users expect from every other canvas application.
      if (wheel.ctrlKey || wheel.metaKey) {
        this.zoomBy(0.999 ** wheel.deltaY, new Point(wheel.offsetX, wheel.offsetY));
        return;
      }

      const transform = this.canvas.viewportTransform;
      transform[4] -= wheel.deltaX;
      transform[5] -= wheel.deltaY;
      this.canvas.setViewportTransform(transform);
      this.requestRender();
      this.requestOverlayRender();
    });

    this.registerTouchGestures();
  }

  /**
   * Two-finger pinch-zoom and pan.
   *
   * Registered as native listeners on the upper canvas rather than through
   * Fabric: Fabric maps the first touch to mouse events (which is what makes
   * finger drawing work), so multi-touch has to be intercepted before it turns
   * a second finger into a stray stroke.
   */
  private registerTouchGestures(): void {
    const element = this.canvas.upperCanvasEl;
    if (!element) return;

    const distanceBetween = (touches: TouchList): number =>
      Math.hypot(
        touches[0].clientX - touches[1].clientX,
        touches[0].clientY - touches[1].clientY,
      );

    const midpoint = (touches: TouchList): { x: number; y: number } => {
      const rect = element.getBoundingClientRect();
      return {
        x: (touches[0].clientX + touches[1].clientX) / 2 - rect.left,
        y: (touches[0].clientY + touches[1].clientY) / 2 - rect.top,
      };
    };

    element.addEventListener(
      'touchstart',
      (event) => {
        if (event.touches.length !== 2) return;

        // Abandon any stroke the first finger started — the user is gesturing,
        // not drawing, and leaving it live would commit a stray mark.
        if (this.activeStrokeId && this.activeStrokeId !== 'object-eraser') {
          this.live.delete(this.activeStrokeId);
          this.requestOverlayRender();
        }
        this.activeStrokeId = null;

        this.pinchStartDistance = distanceBetween(event.touches);
        this.pinchStartZoom = this.canvas.getZoom();
        this.lastPanPoint = midpoint(event.touches);
        this.isPanning = true;
      },
      { passive: false },
    );

    element.addEventListener(
      'touchmove',
      (event) => {
        if (event.touches.length !== 2 || !this.lastPanPoint) return;
        event.preventDefault();

        const centre = midpoint(event.touches);
        const distance = distanceBetween(event.touches);

        if (this.pinchStartDistance > 0) {
          const target = this.pinchStartZoom * (distance / this.pinchStartDistance);
          this.setZoom(target, new Point(centre.x, centre.y));
        }

        const transform = this.canvas.viewportTransform;
        transform[4] += centre.x - this.lastPanPoint.x;
        transform[5] += centre.y - this.lastPanPoint.y;
        this.canvas.setViewportTransform(transform);
        this.lastPanPoint = centre;

        this.requestRender();
        this.requestOverlayRender();
      },
      { passive: false },
    );

    const endGesture = (event: TouchEvent): void => {
      if (event.touches.length >= 2) return;
      this.isPanning = false;
      this.lastPanPoint = null;
      this.pinchStartDistance = 0;
    };

    element.addEventListener('touchend', endGesture);
    element.addEventListener('touchcancel', endGesture);
  }

  private beginPan(point: Point): void {
    this.isPanning = true;
    this.lastPanPoint = { x: point.x, y: point.y };
    this.canvas.setCursor('grabbing');
  }

  private continuePan(point: Point): void {
    if (!this.lastPanPoint) return;

    const transform = this.canvas.viewportTransform;
    transform[4] += point.x - this.lastPanPoint.x;
    transform[5] += point.y - this.lastPanPoint.y;
    this.canvas.setViewportTransform(transform);
    this.lastPanPoint = { x: point.x, y: point.y };

    this.requestRender();
    this.requestOverlayRender();
  }

  private endPan(): void {
    this.isPanning = false;
    this.lastPanPoint = null;
    this.canvas.setCursor('default');
  }

  private zoomBy(factor: number, around: Point): void {
    this.setZoom(this.canvas.getZoom() * factor, around);
  }

  setZoom(zoom: number, around?: Point): void {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const centre = around ?? new Point(this.canvas.getWidth() / 2, this.canvas.getHeight() / 2);

    this.canvas.zoomToPoint(centre, clamped);
    this.options.callbacks.onZoomChange(clamped);
    this.requestRender();
    this.requestOverlayRender();
  }

  zoomIn(): void {
    this.setZoom(this.canvas.getZoom() * 1.2);
  }

  zoomOut(): void {
    this.setZoom(this.canvas.getZoom() / 1.2);
  }

  resetViewport(): void {
    this.canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    this.options.callbacks.onZoomChange(1);
    this.requestRender();
    this.requestOverlayRender();
  }

  setSpaceHeld(held: boolean): void {
    this.isSpaceHeld = held;
    this.canvas.defaultCursor = held ? 'grab' : 'default';
  }

  getZoom(): number {
    return this.canvas.getZoom();
  }

  /** Converts a board point to viewport pixels — used to place cursor labels. */
  toViewportPoint(point: StrokePointData): { x: number; y: number } {
    const [a, b, c, d, e, f] = this.canvas.viewportTransform;

    return {
      x: point.x * a + point.y * c + e,
      y: point.x * b + point.y * d + f,
    };
  }

  // -------------------------------------------------------------------------
  // Render loop
  // -------------------------------------------------------------------------

  /**
   * A single animation-frame loop drives every repaint.
   *
   * Rendering on each incoming event would repaint many times per frame for
   * pixels the display never shows. Coalescing into one rAF means the canvas
   * repaints at most once per frame no matter how many peers are drawing.
   */
  private startRenderLoop(): void {
    const tick = (): void => {
      if (this.disposed) return;

      this.flushPendingPoints();

      if (this.sceneDirty) {
        this.sceneDirty = false;
        this.canvas.renderAll();
        // A scene repaint wipes the overlay Fabric shares with us, so anything
        // in flight has to be redrawn on top of it.
        this.overlayDirty = this.live.size > 0;
      }

      if (this.overlayDirty) {
        this.overlayDirty = false;
        this.renderOverlay();
      }

      this.frameHandle = requestAnimationFrame(tick);
    };

    this.frameHandle = requestAnimationFrame(tick);
  }

  private requestRender(): void {
    this.sceneDirty = true;
  }

  private requestOverlayRender(): void {
    this.overlayDirty = true;
  }

  /** Paints every in-flight stroke onto Fabric's overlay context. */
  private renderOverlay(): void {
    const ctx = this.canvas.contextTop;
    if (!ctx) return;

    this.canvas.clearContext(ctx);
    if (this.live.size === 0) return;

    ctx.save();

    // Match the scene transform so overlay strokes line up with committed ones
    // at any zoom or pan offset.
    const [a, b, c, d, e, f] = this.canvas.viewportTransform;
    ctx.transform(a, b, c, d, e, f);

    for (const stroke of this.live.values()) {
      ctx.globalAlpha = stroke.opacity;
      ctx.globalCompositeOperation =
        stroke.tool === 'ERASER' ? 'destination-out' : 'source-over';
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.brushSize;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      traceSmoothPath(ctx, stroke.points);
      ctx.stroke();
    }

    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // -------------------------------------------------------------------------
  // Teardown
  // -------------------------------------------------------------------------

  async dispose(): Promise<void> {
    this.disposed = true;

    if (this.frameHandle !== null) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = null;
    }

    this.objects.clear();
    this.geometry.clear();
    this.live.clear();

    // Fabric's dispose is async in v6 — awaiting it prevents a torn-down canvas
    // from being rendered into during a fast route change.
    await this.canvas.dispose();
  }
}
