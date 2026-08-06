import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class DeleteRoomQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Identity requesting deletion. Must match the room owner while the room still has an owner.',
  })
  @IsOptional()
  @IsUUID('4')
  userId?: string;
}
