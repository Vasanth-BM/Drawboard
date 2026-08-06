import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export enum RoomVisibilityDto {
  PUBLIC = 'PUBLIC',
  PRIVATE = 'PRIVATE',
}

export class CreateRoomDto {
  @ApiProperty({ example: 'Sprint 42 retro', minLength: 1, maxLength: 80 })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value))
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({
    enum: RoomVisibilityDto,
    default: RoomVisibilityDto.PUBLIC,
    description: 'PRIVATE rooms are excluded from listings but still joinable by code.',
  })
  @IsOptional()
  @IsEnum(RoomVisibilityDto)
  visibility?: RoomVisibilityDto;

  @ApiPropertyOptional({
    minLength: 4,
    maxLength: 72,
    description: 'Optional passphrase required to join. Stored as a scrypt hash, never in plain text.',
  })
  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(72)
  password?: string;

  @ApiPropertyOptional({ minimum: 2, maximum: 200, default: 50 })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(200)
  maxParticipants?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing identity that becomes the room OWNER. A new anonymous user is created when omitted.',
  })
  @IsOptional()
  @IsUUID('4')
  ownerId?: string;

  @ApiPropertyOptional({ example: 'Ada Lovelace', maxLength: 64, description: 'Owner display name when `ownerId` is omitted.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  ownerDisplayName?: string;
}
