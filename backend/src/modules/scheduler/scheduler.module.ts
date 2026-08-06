import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { DrawingModule } from '../drawing/drawing.module';
import { RoomModule } from '../room/room.module';
import { UsersModule } from '../users/users.module';
import { RoomCleanupService } from './room-cleanup.service';
import { SnapshotScheduler } from './snapshot.scheduler';

/**
 * Background maintenance.
 *
 * Kept in its own module on purpose: cleanup needs the room domain *and* the
 * drawing domain, and putting it inside either one would create a cycle
 * between them. A scheduler that depends on both, and that nothing depends on,
 * keeps the domain graph acyclic.
 */
@Module({
  imports: [ScheduleModule.forRoot(), RoomModule, DrawingModule, UsersModule],
  providers: [RoomCleanupService, SnapshotScheduler],
  exports: [RoomCleanupService, SnapshotScheduler],
})
export class SchedulerModule {}
