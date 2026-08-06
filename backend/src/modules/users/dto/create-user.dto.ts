import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

import { HEX_COLOR_PATTERN } from '../../../common/utils/color.util';

export class CreateUserDto {
  @ApiPropertyOptional({
    example: 'Ada Lovelace',
    minLength: 1,
    maxLength: 64,
    description: 'Display name. A friendly name is generated when omitted.',
  })
  @IsOptional()
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(64)
  displayName?: string;

  @ApiPropertyOptional({ example: '#4F46E5', description: 'Presence colour (#RGB, #RRGGBB, #RRGGBBAA)' })
  @IsOptional()
  @IsString()
  @Matches(HEX_COLOR_PATTERN, { message: 'color must be a hex colour such as #4F46E5' })
  color?: string;

  @ApiPropertyOptional({ example: 'ada@example.com' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isAnonymous?: boolean;
}
