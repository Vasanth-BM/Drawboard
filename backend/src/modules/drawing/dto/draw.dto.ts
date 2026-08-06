import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID, ValidateNested } from 'class-validator';

import type {
  DrawEndPayload,
  DrawMovePayload,
  DrawStartPayload,
} from '../../../shared/types/socket-events';
import { PointDto } from './point.dto';
import { StrokeStyleDto } from './stroke-style.dto';

/**
 * WebSocket payload contracts for the drawing lifecycle.
 *
 * Array sizes are bounded at the DTO layer so a hostile client cannot force the
 * server to allocate an unbounded array *before* any business logic runs — the
 * validation pipe rejects the frame during transformation. The configured
 * `MAX_POINTS_PER_STROKE` is applied again in the service; this is the coarse
 * outer guard, that is the tunable one.
 */

export class DrawStartDto extends StrokeStyleDto implements DrawStartPayload {
  @ApiProperty({ format: 'uuid', description: 'Client-generated stroke id — enables optimistic rendering' })
  @IsUUID('4')
  strokeId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  roomId!: string;

  @ApiProperty({ type: () => PointDto })
  @ValidateNested()
  @Type(() => PointDto)
  point!: PointDto;
}

export class DrawMoveDto implements DrawMovePayload {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  strokeId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  roomId!: string;

  @ApiProperty({
    type: () => [PointDto],
    description: 'Points batched since the previous emit (the client flushes on animation frames)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(512)
  @ValidateNested({ each: true })
  @Type(() => PointDto)
  points!: PointDto[];
}

export class DrawEndDto extends StrokeStyleDto implements DrawEndPayload {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  strokeId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  roomId!: string;

  @ApiProperty({
    type: () => [PointDto],
    description:
      'Complete, authoritative geometry for the stroke. Sent once at the end rather than reassembled from the draw-move stream, so a dropped frame cannot corrupt what is persisted.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50_000)
  @ValidateNested({ each: true })
  @Type(() => PointDto)
  points!: PointDto[];
}
