import { Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { Prisma, Stroke } from '@prisma/client';
import type { Logger } from 'winston';

import {
  NothingToRedoException,
  NothingToUndoException,
  StrokeLimitExceededException,
} from '../../common/exceptions/domain.exceptions';
import { normalizeHexColor } from '../../common/utils/color.util';
import {
  computeBounds,
  flattenPoints,
  simplifyPoints,
} from '../../common/utils/stroke-geometry.util';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import type { SerializedStroke, StrokePointData } from '../../shared/types/drawing.types';
import { RoomRepository } from '../room/room.repository';
import type { DrawEndDto } from './dto/draw.dto';
import { StrokeEntity } from './entities/stroke.entity';
import { SnapshotRepository } from './snapshot.repository';
import { StrokeRepository } from './stroke.repository';

export interface BoardState {
  strokes: SerializedStroke[];
  sequence: number;
  snapshotId: string | null;
  fromSnapshot: boolean;
}

export interface BoardDelta {
  strokes: SerializedStroke[];
  sequence: number;
  removedStrokeIds: string[];
}

/**
 * The drawing domain.
 *
 * Two invariants drive everything here:
 *
 *  1. **Only events are synchronised, never pixels.** A stroke is persisted as
 *     geometry + style, so any client can reproduce the board at any zoom level,
 *     and a late joiner replays history rather than downloading an image.
 *
 *  2. **The server is the ordering authority.** Clients generate stroke *ids*
 *     (so they can render optimistically with zero latency) but never sequence
 *     numbers. Sequences come from an atomic database increment, which is what
 *     makes replay deterministic for everyone regardless of arrival order.
 */
@Injectable()
export class DrawingService {
  constructor(
    private readonly strokeRepository: StrokeRepository,
    private readonly snapshotRepository: SnapshotRepository,
    private readonly roomRepository: RoomRepository,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  // -------------------------------------------------------------------------
  // Persist
  // -------------------------------------------------------------------------

  /**
   * Persists a completed stroke and assigns it a room sequence.
   *
   * Called on `draw-end` only. Persisting each `draw-move` batch would multiply
   * writes by ~60 per second per drawing user for no benefit: the in-flight
   * stroke is already mirrored to every peer by the broadcast path, and the
   * client sends complete geometry at the end.
   */
  async persistStroke(
    roomId: string,
    userId: string,
    dto: DrawEndDto,
  ): Promise<{ stroke: Stroke; serialized: SerializedStroke }> {
    const { maxPointsPerStroke, maxStrokesPerRoom, maxBrushSize } = this.config.drawing;

    const visibleCount = await this.strokeRepository.countVisible(roomId);
    if (visibleCount >= maxStrokesPerRoom) {
      throw new StrokeLimitExceededException(maxStrokesPerRoom);
    }

    // Simplify first, then clamp: simplification usually brings a long stroke
    // under the limit on its own, so truncating first would throw away detail
    // that did not need to be lost.
    const simplified = simplifyPoints(dto.points as StrokePointData[]);
    const points = simplified.slice(0, maxPointsPerStroke);
    const bounds = computeBounds(points);

    const stroke = await this.prisma.transaction(async (tx) => {
      const sequence = await this.roomRepository.allocateStrokeSequence(roomId, tx);

      const created = await this.strokeRepository.create(
        {
          id: dto.strokeId,
          roomId,
          userId,
          tool: dto.tool,
          color: normalizeHexColor(dto.color) ?? '#111827',
          brushSize: Math.min(dto.brushSize, maxBrushSize),
          opacity: dto.opacity ?? 1,
          sequence,
          pointCount: points.length,
          points: flattenPoints(points) as Prisma.InputJsonValue,
          minX: bounds.minX,
          minY: bounds.minY,
          maxX: bounds.maxX,
          maxY: bounds.maxY,
        },
        tx,
      );

      // New work invalidates this user's redo history (standard editor
      // semantics) — inside the same transaction so the two can never diverge.
      await this.strokeRepository.purgeRedoStack(roomId, userId, tx);

      return created;
    });

    if (this.config.drawing.normalizeStrokePoints) {
      // Analytics projection only; failure must never fail the draw.
      void this.writeNormalizedPoints(stroke.id, points).catch((error: unknown) =>
        this.logger.warn('normalized point projection failed', {
          context: 'DrawingService',
          strokeId: stroke.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }

    this.logger.debug('stroke persisted', {
      context: 'DrawingService',
      roomId,
      userId,
      strokeId: stroke.id,
      sequence: stroke.sequence,
      rawPoints: dto.points.length,
      storedPoints: points.length,
    });

    return { stroke, serialized: StrokeEntity.toSerialized(stroke) };
  }

  private writeNormalizedPoints(strokeId: string, points: StrokePointData[]): Promise<number> {
    return this.strokeRepository.createNormalizedPoints(
      points.map((point, idx) => ({
        strokeId,
        idx,
        x: point.x,
        y: point.y,
        pressure: point.p ?? 0.5,
      })),
    );
  }

  // -------------------------------------------------------------------------
  // Read / replay
  // -------------------------------------------------------------------------

  /**
   * Full board state for a joining client.
   *
   * Seeds from the newest snapshot when one exists and replays only the strokes
   * written since — so join cost stays flat as a board ages instead of growing
   * with its entire history.
   */
  async getBoardState(roomId: string): Promise<BoardState> {
    const snapshot = await this.snapshotRepository.findLatest(roomId);

    if (!snapshot) {
      const strokes = await this.strokeRepository.findVisibleByRoom(roomId);
      return {
        strokes: strokes.map((stroke) => StrokeEntity.toSerialized(stroke)),
        sequence: strokes.at(-1)?.sequence ?? 0,
        snapshotId: null,
        fromSnapshot: false,
      };
    }

    const base = this.readSnapshotPayload(snapshot.payload);
    const delta = await this.strokeRepository.findVisibleByRoom(roomId, snapshot.sequence);

    // Strokes inside the snapshot may have been undone or erased afterwards;
    // drop them so a replay never resurrects removed work.
    const removedIds = new Set(
      await this.strokeRepository.findRemovedIds(roomId, snapshot.sequence),
    );

    const strokes = [
      ...base.filter((stroke) => !removedIds.has(stroke.id)),
      ...delta.map((stroke) => StrokeEntity.toSerialized(stroke)),
    ];

    return {
      strokes,
      sequence: Math.max(snapshot.sequence, delta.at(-1)?.sequence ?? 0),
      snapshotId: snapshot.id,
      fromSnapshot: true,
    };
  }

  /** Incremental catch-up after a reconnect or a missed event. */
  async getBoardDelta(roomId: string, sinceSequence: number): Promise<BoardDelta> {
    const [strokes, removedStrokeIds] = await Promise.all([
      this.strokeRepository.findVisibleByRoom(roomId, sinceSequence),
      this.strokeRepository.findRemovedIds(roomId, sinceSequence),
    ]);

    return {
      strokes: strokes.map((stroke) => StrokeEntity.toSerialized(stroke)),
      sequence: strokes.at(-1)?.sequence ?? sinceSequence,
      removedStrokeIds,
    };
  }

  private readSnapshotPayload(payload: unknown): SerializedStroke[] {
    if (!Array.isArray(payload)) return [];
    return payload as SerializedStroke[];
  }

  // -------------------------------------------------------------------------
  // Undo / redo / erase / clear
  // -------------------------------------------------------------------------

  /**
   * Undoes the caller's most recent stroke.
   *
   * Scoped to `userId` by construction: collaborative undo that reached across
   * users would let one person silently revert another's work, which is the
   * single most confusing behaviour a shared canvas can have.
   */
  async undo(roomId: string, userId: string): Promise<{ strokeId: string }> {
    const strokeId = await this.prisma.transaction(async (tx) => {
      const stroke = await this.strokeRepository.findLatestVisibleByUser(roomId, userId, tx);
      if (!stroke) throw new NothingToUndoException();

      await this.strokeRepository.softDelete([stroke.id], 'UNDO', tx);
      await this.roomRepository.touchActivity(roomId, tx);
      return stroke.id;
    });

    this.logger.debug('stroke undone', { context: 'DrawingService', roomId, userId, strokeId });
    return { strokeId };
  }

  /** Restores the caller's most recently undone stroke. */
  async redo(roomId: string, userId: string): Promise<{ stroke: SerializedStroke }> {
    const restored = await this.prisma.transaction(async (tx) => {
      const candidate = await this.strokeRepository.findLatestUndoneByUser(roomId, userId, tx);
      if (!candidate) throw new NothingToRedoException();

      const stroke = await this.strokeRepository.restore(candidate.id, tx);
      await this.roomRepository.touchActivity(roomId, tx);
      return stroke;
    });

    this.logger.debug('stroke redone', {
      context: 'DrawingService',
      roomId,
      userId,
      strokeId: restored.id,
    });

    return { stroke: StrokeEntity.toSerialized(restored) };
  }

  /**
   * Object eraser: removes whole strokes regardless of author.
   *
   * The requested ids are re-scoped to the room server-side, so a client cannot
   * erase strokes belonging to a board it is not in even if it guesses ids.
   */
  async erase(roomId: string, userId: string, strokeIds: string[]): Promise<{ strokeIds: string[] }> {
    const removed = await this.prisma.transaction(async (tx) => {
      const owned = await tx.stroke.findMany({
        where: { id: { in: strokeIds }, roomId, deletedAt: null },
        select: { id: true },
      });

      const ids = owned.map((row) => row.id);
      if (ids.length > 0) {
        await this.strokeRepository.softDelete(ids, 'ERASE', tx);
        await this.roomRepository.touchActivity(roomId, tx);
      }

      return ids;
    });

    this.logger.debug('strokes erased', {
      context: 'DrawingService',
      roomId,
      userId,
      count: removed.length,
    });

    return { strokeIds: removed };
  }

  /** Clears the whole board. Removed strokes are not redoable. */
  async clearBoard(roomId: string, userId: string): Promise<{ clearedStrokeIds: string[] }> {
    const clearedStrokeIds = await this.prisma.transaction(async (tx) => {
      const ids = await this.strokeRepository.softDeleteAllVisible(roomId, 'CLEAR', tx);
      await this.roomRepository.touchActivity(roomId, tx);
      return ids;
    });

    this.logger.info('board cleared', {
      context: 'DrawingService',
      roomId,
      userId,
      count: clearedStrokeIds.length,
    });

    return { clearedStrokeIds };
  }

  // -------------------------------------------------------------------------
  // Introspection
  // -------------------------------------------------------------------------

  async getHistoryAvailability(
    roomId: string,
    userId: string,
  ): Promise<{ canUndo: boolean; canRedo: boolean }> {
    const [undoable, redoable] = await Promise.all([
      this.strokeRepository.countUndoable(roomId, userId),
      this.strokeRepository.countRedoable(roomId, userId),
    ]);

    return { canUndo: undoable > 0, canRedo: redoable > 0 };
  }

  countVisibleStrokes(roomId: string): Promise<number> {
    return this.strokeRepository.countVisible(roomId);
  }
}
