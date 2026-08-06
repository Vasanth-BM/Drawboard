import { Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { Prisma, RoomSnapshot } from '@prisma/client';
import type { Logger } from 'winston';

import { AppConfigService } from '../../config/app-config.service';
import { RealtimeEventBus } from '../../shared/events/realtime-event-bus';
import type { SerializedStroke } from '../../shared/types/drawing.types';
import { StrokeEntity } from './entities/stroke.entity';
import { SnapshotRepository } from './snapshot.repository';
import { StrokeRepository } from './stroke.repository';

export interface SnapshotResult {
  snapshot: RoomSnapshot | null;
  skipped: boolean;
  reason?: string;
}

/**
 * Board compaction.
 *
 * A snapshot is a single row holding every *visible* stroke up to a sequence.
 * Without it, a board that has accumulated 10 000 strokes costs 10 000 rows to
 * join; with it, the same join is one row plus whatever has happened since.
 *
 * Snapshots are a cache, never the system of record: the strokes they compact
 * are still on disk, so a corrupt or missing snapshot degrades performance,
 * not correctness.
 */
@Injectable()
export class SnapshotService {
  constructor(
    private readonly snapshotRepository: SnapshotRepository,
    private readonly strokeRepository: StrokeRepository,
    private readonly config: AppConfigService,
    private readonly eventBus: RealtimeEventBus,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  /**
   * Creates a snapshot for a room when it is worth creating one.
   *
   * @param force bypass the "enough new strokes" heuristic (used on demand)
   */
  async createSnapshot(roomId: string, force = false): Promise<SnapshotResult> {
    const { snapshotMinStrokes, snapshotRetention } = this.config.room;

    const [latest, strokes] = await Promise.all([
      this.snapshotRepository.findLatest(roomId),
      this.strokeRepository.findVisibleByRoom(roomId),
    ]);

    if (strokes.length === 0) {
      return { snapshot: null, skipped: true, reason: 'board is empty' };
    }

    const headSequence = strokes[strokes.length - 1].sequence;

    if (latest && latest.sequence >= headSequence && !force) {
      return { snapshot: null, skipped: true, reason: 'no new strokes since last snapshot' };
    }

    const newStrokeCount = latest
      ? strokes.filter((stroke) => stroke.sequence > latest.sequence).length
      : strokes.length;

    if (!force && newStrokeCount < snapshotMinStrokes) {
      return {
        snapshot: null,
        skipped: true,
        reason: `only ${newStrokeCount} new strokes (minimum ${snapshotMinStrokes})`,
      };
    }

    const payload: SerializedStroke[] = strokes.map((stroke) => StrokeEntity.toSerialized(stroke));
    const serialized = JSON.stringify(payload);

    const snapshot = await this.snapshotRepository.create({
      roomId,
      sequence: headSequence,
      strokeCount: payload.length,
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      payload: payload as unknown as Prisma.InputJsonValue,
    });

    await this.snapshotRepository.prune(roomId, snapshotRetention);

    this.logger.info('snapshot created', {
      context: 'SnapshotService',
      roomId,
      snapshotId: snapshot.id,
      sequence: snapshot.sequence,
      strokeCount: snapshot.strokeCount,
      sizeBytes: snapshot.sizeBytes,
    });

    this.eventBus.emit('room.snapshot.created', {
      roomId,
      snapshotId: snapshot.id,
      sequence: snapshot.sequence,
    });

    return { snapshot, skipped: false };
  }

  getLatest(roomId: string): Promise<RoomSnapshot | null> {
    return this.snapshotRepository.findLatest(roomId);
  }

  listForRoom(roomId: string, take = 10): Promise<RoomSnapshot[]> {
    return this.snapshotRepository.findByRoom(roomId, take);
  }

  /**
   * Drops soft-deleted strokes that are already older than the newest snapshot.
   *
   * Safe because a stroke removed before the snapshot's sequence is, by
   * definition, absent from that snapshot's payload — nothing can still need
   * it. This is what stops `strokes` growing forever on a long-lived board.
   */
  async compactRemovedStrokes(roomId: string, olderThan: Date): Promise<number> {
    const deleted = await this.strokeRepository.hardDeleteRemovedBefore(roomId, olderThan);

    if (deleted > 0) {
      this.logger.debug('compacted removed strokes', {
        context: 'SnapshotService',
        roomId,
        deleted,
      });
    }

    return deleted;
  }
}
