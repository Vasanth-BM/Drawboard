import { ApiProperty } from '@nestjs/swagger';
import type { RoomParticipant, User } from '@prisma/client';

import type { ParticipantRoleName, PublicParticipant } from '../../../shared/types/room.types';

export type ParticipantWithUser = RoomParticipant & { user?: User | null };

/**
 * API projection of a `RoomParticipant`, flattened with the user profile.
 *
 * The client renders one presence list; making it stitch a participant row to a
 * user row would mean shipping two collections and a join. Flattening here
 * keeps the socket frames small and the UI dumb.
 */
export class ParticipantEntity implements PublicParticipant {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ example: 'Ada Lovelace' })
  displayName!: string;

  @ApiProperty({ example: '#4F46E5' })
  color!: string;

  @ApiProperty({ enum: ['OWNER', 'EDITOR', 'VIEWER'] })
  role!: ParticipantRoleName;

  @ApiProperty({ example: true, description: 'Whether the participant currently holds a live socket' })
  isActive!: boolean;

  @ApiProperty({ format: 'date-time' })
  joinedAt!: string;

  static fromModel(participant: ParticipantWithUser): ParticipantEntity {
    const entity = new ParticipantEntity();
    entity.id = participant.id;
    entity.userId = participant.userId;
    entity.displayName = participant.user?.displayName ?? 'Guest';
    entity.color = participant.user?.color ?? '#94A3B8';
    entity.role = participant.role;
    entity.isActive = participant.isActive;
    entity.joinedAt = participant.joinedAt.toISOString();
    return entity;
  }

  static toPublic(participant: ParticipantWithUser): PublicParticipant {
    return ParticipantEntity.fromModel(participant);
  }
}
