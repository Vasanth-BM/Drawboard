import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

import { HEX_COLOR_PATTERN } from '../../../common/utils/color.util';

export class JoinRoomDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Returning identity. A new anonymous user is created when omitted.',
  })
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

  @ApiPropertyOptional({ description: 'Required when the room is password protected.' })
  @IsOptional()
  @IsString()
  @MaxLength(72)
  password?: string;
}
