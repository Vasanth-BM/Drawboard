import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Room, RoomParticipant, User } from '@prisma/client';

import type { PublicRoom } from '../../../shared/types/room.types';
import { ParticipantEntity } from './participant.entity';

/** Room row joined with the participant rows needed for the presence counts. */
export type RoomWithParticipants = Room & {
  participants?: Array<RoomParticipant & { user?: User }>;
};

/**
 * API projection of a `Room`.
 *
 * Note `isProtected`: the password *hash* never leaves the server, but the
 * client still needs to know whether to render a passphrase field — so the
 * boolean is derived here rather than exposing the column.
 */
export class RoomEntity implements PublicRoom {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'AB12CD', description: '6–8 character shareable join code' })
  code!: string;

  @ApiProperty({ example: 'Sprint 42 retro' })
  name!: string;

  @ApiProperty({ enum: ['PUBLIC', 'PRIVATE'] })
  visibility!: 'PUBLIC' | 'PRIVATE';

  @ApiProperty({ example: false, description: 'True when a passphrase is required to join' })
  isProtected!: boolean;

  @ApiProperty({ example: 50 })
  maxParticipants!: number;

  @ApiProperty({ example: 3, description: 'Everyone who has ever joined' })
  participantCount!: number;

  @ApiProperty({ example: 2, description: 'Currently connected participants' })
  activeParticipantCount!: number;

  @ApiProperty({ example: 128, description: 'Latest stroke sequence — use as a sync cursor' })
  strokeSequence!: number;

  @ApiProperty({ format: 'uuid', nullable: true })
  ownerId!: string | null;

  @ApiProperty({ format: 'date-time' })
  lastActivityAt!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiPropertyOptional({ type: () => [ParticipantEntity] })
  participants?: ParticipantEntity[];

  static fromModel(room: RoomWithParticipants, includeParticipants = false): RoomEntity {
    const participants = room.participants ?? [];

    const entity = new RoomEntity();
    entity.id = room.id;
    entity.code = room.code;
    entity.name = room.name;
    entity.visibility = room.visibility;
    entity.isProtected = room.passwordHash !== null;
    entity.maxParticipants = room.maxParticipants;
    entity.participantCount = participants.length;
    entity.activeParticipantCount = participants.filter((p) => p.isActive).length;
    entity.strokeSequence = room.strokeSequence;
    entity.ownerId = room.ownerId;
    entity.lastActivityAt = room.lastActivityAt.toISOString();
    entity.createdAt = room.createdAt.toISOString();

    if (includeParticipants) {
      entity.participants = participants.map((participant) =>
        ParticipantEntity.fromModel(participant),
      );
    }

    return entity;
  }

  /** WebSocket projection — same data, no nested participants (sent separately). */
  static toPublic(room: RoomWithParticipants): PublicRoom {
    const { participants: _participants, ...rest } = RoomEntity.fromModel(room);
    return rest;
  }
}
