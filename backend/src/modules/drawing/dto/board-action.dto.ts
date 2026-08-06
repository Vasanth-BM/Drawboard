import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

import type {
  ClearBoardPayload,
  CursorUpdatePayload,
  ErasePayload,
  HeartbeatPayload,
  LeaveRoomPayload,
  RedoPayload,
  SyncRequestPayload,
  UndoPayload,
} from '../../../shared/types/socket-events';

/** Base for every room-scoped socket payload. `WsInRoomGuard` reads `roomId`. */
export class RoomScopedDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  roomId!: string;
}

export class EraseDto extends RoomScopedDto implements ErasePayload {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Whole strokes to remove (object eraser). Hit testing happens client-side; the server re-validates ownership of the room.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  strokeIds!: string[];
}

export class UndoDto extends RoomScopedDto implements UndoPayload {}

export class RedoDto extends RoomScopedDto implements RedoPayload {}

export class ClearBoardDto extends RoomScopedDto implements ClearBoardPayload {}

export class LeaveRoomWsDto implements LeaveRoomPayload {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  roomId!: string;
}

export class CursorUpdateDto extends RoomScopedDto implements CursorUpdatePayload {
  @ApiProperty({ example: 512.5 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000)
  @Max(1_000_000)
  x!: number;

  @ApiProperty({ example: 310.25 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000)
  @Max(1_000_000)
  y!: number;

  @ApiPropertyOptional({ default: true, description: 'False when the pointer leaves the canvas' })
  @IsOptional()
  @IsBoolean()
  visible?: boolean;
}

export class SyncRequestDto extends RoomScopedDto implements SyncRequestPayload {
  @ApiProperty({
    example: 0,
    minimum: 0,
    description: 'Return every stroke with a higher sequence. Send 0 for a full replay.',
  })
  @IsInt()
  @Min(0)
  sinceSequence!: number;
}

export class HeartbeatDto implements HeartbeatPayload {
  @ApiProperty({
    example: 1754476800000,
    description: 'Client clock at send time; echoed back so the client can compute round-trip time.',
  })
  @IsInt()
  @Min(0)
  sentAt!: number;
}
