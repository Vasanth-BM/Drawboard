import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

import { HEX_COLOR_PATTERN } from '../../../common/utils/color.util';

export class AnonymousAuthDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing identity to re-issue a token for. A new one is minted when omitted or unknown.',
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

  @ApiPropertyOptional({ example: '#4F46E5' })
  @IsOptional()
  @IsString()
  @Matches(HEX_COLOR_PATTERN, { message: 'color must be a hex colour such as #4F46E5' })
  color?: string;
}
