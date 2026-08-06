import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { Logger } from 'winston';

import { AppConfigService } from '../../config/app-config.service';
import { SnapshotService } from '../drawing/snapshot.service';
import { RoomRepository } from '../room/room.repository';

export interface SnapshotSweepReport {
  scannedRooms: number;
  snapshotsCreated: number;
  skipped: number;
  compactedStrokes: number;
  durationMs: number;
}

const JOB_NAME = 'room-snapshots';

/**
 * Periodic board compaction.
 *
 * Only rooms that have seen activity within the last interval are considered —
 * snapshotting an idle board would rewrite an identical payload every tick for
 * no benefit. `SnapshotService` applies the second filter (enough new strokes
 * to be worth a row).
 */
@Injectable()
export class SnapshotScheduler implements OnModuleInit {
  private running = false;
  private lastReport: SnapshotSweepReport | null = null;

  constructor(
    private readonly snapshotService: SnapshotService,
    private readonly roomRepository: RoomRepository,
    private readonly config: AppConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    if (this.config.isTest) return;

    const intervalMs = this.config.room.snapshotIntervalMinutes * 60_000;

    const interval = setInterval(() => {
      void this.runSweep().catch((error: unknown) =>
        this.logger.error('snapshot sweep failed', {
          context: 'SnapshotScheduler',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }, intervalMs);

    this.schedulerRegistry.addInterval(JOB_NAME, interval);

    this.logger.info('snapshot sweep scheduled', {
      context: 'SnapshotScheduler',
      intervalMinutes: this.config.room.snapshotIntervalMinutes,
      minStrokes: this.config.room.snapshotMinStrokes,
      retention: this.config.room.snapshotRetention,
    });
  }

  async runSweep(): Promise<SnapshotSweepReport> {
    if (this.running) {
      return this.lastReport ?? this.emptyReport();
    }

    this.running = true;
    const startedAt = Date.now();
    const report = this.emptyReport();

    try {
      const since = new Date(Date.now() - this.config.room.snapshotIntervalMinutes * 60_000);
      const rooms = await this.roomRepository.findActiveSince(since);
      report.scannedRooms = rooms.length;

      for (const room of rooms) {
        try {
          const result = await this.snapshotService.createSnapshot(room.id);

          if (result.skipped) {
            report.skipped += 1;
            continue;
          }

          report.snapshotsCreated += 1;

          // Once a snapshot exists, strokes removed *before* it are
          // unreachable — safe to drop permanently. The grace period keeps
          // redo working for anything undone in the recent past.
          const graceCutoff = new Date(Date.now() - this.config.room.expirationMinutes * 60_000);
          report.compactedStrokes += await this.snapshotService.compactRemovedStrokes(
            room.id,
            graceCutoff,
          );
        } catch (error) {
          this.logger.error('snapshot failed for room', {
            context: 'SnapshotScheduler',
            roomId: room.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    } finally {
      this.running = false;
    }

    report.durationMs = Date.now() - startedAt;
    this.lastReport = report;

    if (report.snapshotsCreated > 0) {
      this.logger.info('snapshot sweep complete', { context: 'SnapshotScheduler', ...report });
    }

    return report;
  }

  getLastReport(): SnapshotSweepReport | null {
    return this.lastReport;
  }

  private emptyReport(): SnapshotSweepReport {
    return {
      scannedRooms: 0,
      snapshotsCreated: 0,
      skipped: 0,
      compactedStrokes: 0,
      durationMs: 0,
    };
  }
}
