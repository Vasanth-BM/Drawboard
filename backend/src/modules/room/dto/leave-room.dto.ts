import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class LeaveRoomDto {
  @ApiProperty({ format: 'uuid', description: 'Identity leaving the room.' })
  @IsUUID('4')
  userId!: string;
}
