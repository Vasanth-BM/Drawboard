import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { CronJob } from 'cron';
import type { Logger } from 'winston';

import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { RealtimeEventBus } from '../../shared/events/realtime-event-bus';
import { RoomRepository } from '../room/room.repository';
import { UsersService } from '../users/users.service';

export interface CleanupReport {
  scannedRooms: number;
  deletedRooms: number;
  deletedParticipants: number;
  deletedStrokes: number;
  deletedSnapshots: number;
  purgedUsers: number;
  durationMs: number;
}

const JOB_NAME = 'room-cleanup';

/**
 * Reaps inactive rooms.
 *
 * A drawing board is ephemeral: once nobody has touched it for
 * `ROOM_EXPIRATION_MINUTES` it is dead weight — rows nobody will read, holding
 * a join code out of circulation. This job removes them.
 *
 * Two properties matter for correctness:
 *
 *  * **Transactional.** Each room is deleted with its participants, strokes and
 *    snapshots in one transaction, so a failure halfway through can never leave
 *    a joinable room whose contents are gone.
 *  * **Per-room, not one big statement.** One room failing (a lock timeout,
 *    say) must not abort the whole sweep; the rest still get collected and the
 *    failure is reported.
 */
@Injectable()
export class RoomCleanupService implements OnModuleInit {
  private running = false;
  private lastReport: CleanupReport | null = null;

  constructor(
    private readonly roomRepository: RoomRepository,
    private readonly usersService: UsersService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly eventBus: RealtimeEventBus,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  /**
   * Registers the job at runtime rather than with `@Cron('...')`.
   *
   * Decorator arguments are evaluated when the class is defined, long before
   * configuration is loaded — so a decorator literally cannot honour
   * `ROOM_CLEANUP_CRON`. Registering through `SchedulerRegistry` keeps the
   * schedule configurable per environment.
   */
  onModuleInit(): void {
    if (this.config.isTest) return;

    const expression = this.config.room.cleanupCron;

    const job = CronJob.from({
      cronTime: expression,
      onTick: () => {
        void this.runCleanup().catch((error: unknown) =>
          this.logger.error('room cleanup failed', {
            context: 'RoomCleanupService',
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      },
    });

    this.schedulerRegistry.addCronJob(JOB_NAME, job as never);
    job.start();

    this.logger.info('room cleanup scheduled', {
      context: 'RoomCleanupService',
      cron: expression,
      expirationMinutes: this.config.room.expirationMinutes,
    });
  }

  /** Runs a sweep. Safe to call manually (health endpoint, tests, ops). */
  async runCleanup(): Promise<CleanupReport> {
    // A slow sweep must not overlap with the next tick and double-delete work.
    if (this.running) {
      this.logger.warn('cleanup already in progress, skipping tick', {
        context: 'RoomCleanupService',
      });
      return this.lastReport ?? this.emptyReport();
    }

    this.running = true;
    const startedAt = Date.now();

    const report: CleanupReport = this.emptyReport();

    try {
      const cutoff = new Date(Date.now() - this.config.room.expirationMinutes * 60_000);
      const expired = await this.roomRepository.findExpired(cutoff);
      report.scannedRooms = expired.length;

      for (const room of expired) {
        try {
          const outcome = await this.deleteRoomCascade(room.id);

          report.deletedRooms += 1;
          report.deletedParticipants += outcome.participants;
          report.deletedStrokes += outcome.strokes;
          report.deletedSnapshots += outcome.snapshots;

          // Anyone still connected to a board that just vanished needs to be
          // told, or their client will keep emitting into a room that is gone.
          this.eventBus.emit('room.closed', { roomId: room.id, reason: 'expired' });

          this.logger.info('expired room deleted', {
            context: 'RoomCleanupService',
            roomId: room.id,
            code: room.code,
            lastActivityAt: room.lastActivityAt.toISOString(),
            ...outcome,
          });
        } catch (error) {
          this.logger.error('failed to delete expired room', {
            context: 'RoomCleanupService',
            roomId: room.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      report.purgedUsers = await this.usersService.purgeStaleAnonymous(
        new Date(Date.now() - this.config.room.expirationMinutes * 60_000 * 2),
      );
    } finally {
      this.running = false;
    }

    report.durationMs = Date.now() - startedAt;
    this.lastReport = report;

    if (report.deletedRooms > 0) {
      this.logger.info('cleanup sweep complete', { context: 'RoomCleanupService', ...report });
    } else {
      this.logger.debug('cleanup sweep complete (nothing to do)', {
        context: 'RoomCleanupService',
        ...report,
      });
    }

    return report;
  }

  /**
   * Deletes one room and everything under it in a single transaction.
   *
   * Children are removed explicitly, before the room, even though the schema
   * declares `ON DELETE CASCADE`. Two reasons: the counts are needed for the
   * report, and deleting the largest child table (`strokes`) first keeps the
   * final `DELETE FROM rooms` from taking a long cascade lock on a busy board.
   */
  private async deleteRoomCascade(
    roomId: string,
  ): Promise<{ participants: number; strokes: number; snapshots: number }> {
    return this.prisma.transaction(async (tx) => {
      const strokes = await tx.stroke.deleteMany({ where: { roomId } });
      const snapshots = await tx.roomSnapshot.deleteMany({ where: { roomId } });
      const participants = await tx.roomParticipant.deleteMany({ where: { roomId } });
      await tx.room.delete({ where: { id: roomId } });

      return {
        participants: participants.count,
        strokes: strokes.count,
        snapshots: snapshots.count,
      };
    });
  }

  getLastReport(): CleanupReport | null {
    return this.lastReport;
  }

  private emptyReport(): CleanupReport {
    return {
      scannedRooms: 0,
      deletedRooms: 0,
      deletedParticipants: 0,
      deletedStrokes: 0,
      deletedSnapshots: 0,
      purgedUsers: 0,
      durationMs: 0,
    };
  }
}
