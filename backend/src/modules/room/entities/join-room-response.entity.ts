import { ApiProperty } from '@nestjs/swagger';

import { UserEntity } from '../../users/entities/user.entity';
import { ParticipantEntity } from './participant.entity';
import { RoomEntity } from './room.entity';

/**
 * Everything a client needs after joining, in one round trip.
 *
 * `you` is the critical field: the server may have minted a brand new anonymous
 * identity, and the client must persist that id to keep its stroke history and
 * undo stack across reloads.
 */
export class JoinRoomResponseEntity {
  @ApiProperty({ type: () => RoomEntity })
  room!: RoomEntity;

  @ApiProperty({ type: () => ParticipantEntity })
  participant!: ParticipantEntity;

  @ApiProperty({ type: () => [ParticipantEntity], description: 'Currently connected participants' })
  participants!: ParticipantEntity[];

  @ApiProperty({ type: () => UserEntity, description: 'Resolved identity — persist `id` client-side' })
  you!: UserEntity;
}

export class LeaveRoomResponseEntity {
  @ApiProperty({ format: 'uuid' })
  roomId!: string;

  @ApiProperty({ format: 'uuid' })
  participantId!: string;

  @ApiProperty({ example: true })
  left!: boolean;
}

export class DeleteRoomResponseEntity {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'AB12CD' })
  code!: string;

  @ApiProperty({ example: true })
  deleted!: boolean;
}
