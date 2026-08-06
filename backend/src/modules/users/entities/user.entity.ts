import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { User } from '@prisma/client';

import type { PublicUser } from '../../../shared/types/room.types';

/**
 * API projection of a `User`.
 *
 * A dedicated entity (rather than returning the Prisma model) is what keeps
 * columns such as `email` or `deletedAt` from leaking into a public presence
 * list. Anything not declared here cannot be serialised by accident.
 */
export class UserEntity implements PublicUser {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Ada Lovelace', maxLength: 64 })
  displayName!: string;

  @ApiProperty({ example: '#4F46E5', description: 'Presence colour used for cursor and avatar' })
  color!: string;

  @ApiProperty({ example: true })
  isAnonymous!: boolean;

  @ApiPropertyOptional({ format: 'date-time' })
  createdAt?: string;

  static fromModel(user: User): UserEntity {
    const entity = new UserEntity();
    entity.id = user.id;
    entity.displayName = user.displayName;
    entity.color = user.color;
    entity.isAnonymous = user.isAnonymous;
    entity.createdAt = user.createdAt.toISOString();
    return entity;
  }

  /** Minimal shape broadcast over WebSocket (no timestamps — smaller frames). */
  static toPublic(user: User): PublicUser {
    return {
      id: user.id,
      displayName: user.displayName,
      color: user.color,
      isAnonymous: user.isAnonymous,
    };
  }
}
