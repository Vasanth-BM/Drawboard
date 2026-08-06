import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

import { HEX_COLOR_PATTERN } from '../../../common/utils/color.util';
import { ROOM_CODE_PATTERN } from '../../../common/utils/room-code.util';
import type { JoinRoomPayload } from '../../../shared/types/socket-events';

/**
 * `join-room` payload.
 *
 * The room is addressed by *code* rather than id because that is what a user
 * actually has (from a link or a colleague). Codes are normalised before
 * validation so `ab-12cd` and `AB12CD` behave identically.
 */
export class JoinRoomWsDto implements JoinRoomPayload {
  @ApiProperty({ example: 'AB12CD', minLength: 6, maxLength: 8 })
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : value,
  )
  @MinLength(6)
  @MaxLength(8)
  @Matches(ROOM_CODE_PATTERN, { message: 'roomCode must be 6–8 uppercase letters or digits' })
  roomCode!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Returning identity from localStorage' })
  @IsOptional()
  @IsUUID('4')
  userId?: string;

  @ApiPropertyOptional({ example: 'Ada Lovelace', maxLength: 64 })
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(64)
  displayName?: string;

  @ApiPropertyOptional({ example: '#0EA5E9' })
  @IsOptional()
  @IsString()
  @Matches(HEX_COLOR_PATTERN, { message: 'color must be a hex colour such as #0EA5E9' })
  color?: string;

  @ApiPropertyOptional({ description: 'Required for password protected rooms' })
  @IsOptional()
  @IsString()
  @MaxLength(72)
  password?: string;
}
