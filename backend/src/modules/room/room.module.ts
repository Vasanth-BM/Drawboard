import { Module } from '@nestjs/common';

import { UsersModule } from '../users/users.module';
import { ParticipantRepository } from './participant.repository';
import { RoomController } from './room.controller';
import { RoomRepository } from './room.repository';
import { RoomService } from './room.service';

@Module({
  imports: [UsersModule],
  controllers: [RoomController],
  providers: [RoomService, RoomRepository, ParticipantRepository],
  exports: [RoomService, RoomRepository, ParticipantRepository],
})
export class RoomModule {}
