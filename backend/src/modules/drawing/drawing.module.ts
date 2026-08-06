import { Module } from '@nestjs/common';

import { RoomModule } from '../room/room.module';
import { DrawingController } from './drawing.controller';
import { DrawingService } from './drawing.service';
import { SnapshotRepository } from './snapshot.repository';
import { SnapshotService } from './snapshot.service';
import { StrokeRepository } from './stroke.repository';

/**
 * Drawing domain.
 *
 * Depends on `RoomModule` (for room resolution and the atomic sequence
 * allocator) but never the other way around: the room owns its lifecycle, the
 * drawing layer owns its contents. Scheduled work that needs both lives in
 * `SchedulerModule`, which keeps this dependency acyclic.
 */
@Module({
  imports: [RoomModule],
  controllers: [DrawingController],
  providers: [DrawingService, SnapshotService, StrokeRepository, SnapshotRepository],
  exports: [DrawingService, SnapshotService, StrokeRepository, SnapshotRepository],
})
export class DrawingModule {}
