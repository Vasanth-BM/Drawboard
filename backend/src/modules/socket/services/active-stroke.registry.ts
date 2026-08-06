import { Injectable, OnModuleDestroy } from '@nestjs/common';

import { ACTIVE_STROKE_TTL_MS } from '../../../common/constants/app.constants';

interface ActiveStroke {
  strokeId: string;
  roomId: string;
  userId: string;
  socketId: string;
  startedAt: number;
  pointCount: number;
}

/**
 * Tracks strokes that are currently being drawn.
 *
 * A stroke exists on peers' canvases from `draw-start`, but only becomes
 * durable at `draw-end`. If the author disconnects in between — closing the tab
 * mid-line, losing wifi — every other client is left with a half-drawn stroke
 * that will never be committed and that a later re-sync will not remove,
 * because it was never persisted. This registry is what lets the gateway
 * cancel those orphans.
 *
 * State is per-process by design: a socket lives on exactly one node, so the
 * node handling `draw-start` is the same one that sees the disconnect.
 */
@Injectable()
export class ActiveStrokeRegistry implements OnModuleDestroy {
  private readonly strokes = new Map<string, ActiveStroke>();
  private readonly bySocket = new Map<string, Set<string>>();
  private readonly sweeper: NodeJS.Timeout;

  constructor() {
    // Guards against a client that emits draw-start and simply never finishes
    // (a paused debugger, a killed renderer) leaking an entry forever.
    this.sweeper = setInterval(() => this.sweep(), ACTIVE_STROKE_TTL_MS);
    this.sweeper.unref();
  }

  start(entry: Omit<ActiveStroke, 'startedAt' | 'pointCount'>): void {
    this.strokes.set(entry.strokeId, { ...entry, startedAt: Date.now(), pointCount: 1 });

    const owned = this.bySocket.get(entry.socketId) ?? new Set<string>();
    owned.add(entry.strokeId);
    this.bySocket.set(entry.socketId, owned);
  }

  /** Records batched points and returns the running total for this stroke. */
  appendPoints(strokeId: string, count: number): number {
    const stroke = this.strokes.get(strokeId);
    if (!stroke) return 0;
    stroke.pointCount += count;
    return stroke.pointCount;
  }

  isActive(strokeId: string): boolean {
    return this.strokes.has(strokeId);
  }

  get(strokeId: string): ActiveStroke | undefined {
    return this.strokes.get(strokeId);
  }

  finish(strokeId: string): ActiveStroke | undefined {
    const stroke = this.strokes.get(strokeId);
    if (!stroke) return undefined;

    this.strokes.delete(strokeId);
    const owned = this.bySocket.get(stroke.socketId);
    owned?.delete(strokeId);
    if (owned && owned.size === 0) this.bySocket.delete(stroke.socketId);

    return stroke;
  }

  /** Abandons every in-flight stroke owned by a socket (called on disconnect). */
  releaseSocket(socketId: string): ActiveStroke[] {
    const ids = this.bySocket.get(socketId);
    if (!ids || ids.size === 0) return [];

    const abandoned: ActiveStroke[] = [];
    for (const id of ids) {
      const stroke = this.strokes.get(id);
      if (stroke) {
        abandoned.push(stroke);
        this.strokes.delete(id);
      }
    }

    this.bySocket.delete(socketId);
    return abandoned;
  }

  get size(): number {
    return this.strokes.size;
  }

  private sweep(): void {
    const cutoff = Date.now() - ACTIVE_STROKE_TTL_MS;
    for (const [id, stroke] of this.strokes) {
      if (stroke.startedAt < cutoff) this.finish(id);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.sweeper);
    this.strokes.clear();
    this.bySocket.clear();
  }
}
