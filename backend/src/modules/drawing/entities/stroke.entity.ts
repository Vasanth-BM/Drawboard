import { ApiProperty } from '@nestjs/swagger';
import type { Stroke } from '@prisma/client';

import { inflatePoints } from '../../../common/utils/stroke-geometry.util';
import type {
  DrawingToolName,
  SerializedStroke,
  StrokePointData,
} from '../../../shared/types/drawing.types';
import { PointDto } from '../dto/point.dto';

/**
 * API/wire projection of a `Stroke`.
 *
 * Converts the compact flat storage array back into `{x, y, p}` points. The
 * bounding box columns stay server-side: they exist for SQL-level culling and
 * would only bloat every frame the client receives.
 */
export class StrokeEntity implements SerializedStroke {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  roomId!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ enum: ['PENCIL', 'ERASER', 'HIGHLIGHTER'] })
  tool!: DrawingToolName;

  @ApiProperty({ example: '#111827' })
  color!: string;

  @ApiProperty({ example: 4 })
  brushSize!: number;

  @ApiProperty({ example: 1 })
  opacity!: number;

  @ApiProperty({ example: 42, description: 'Per-room ordering key' })
  sequence!: number;

  @ApiProperty({ type: () => [PointDto] })
  points!: StrokePointData[];

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  static fromModel(stroke: Stroke): StrokeEntity {
    const entity = new StrokeEntity();
    entity.id = stroke.id;
    entity.roomId = stroke.roomId;
    entity.userId = stroke.userId;
    entity.tool = stroke.tool;
    entity.color = stroke.color;
    entity.brushSize = stroke.brushSize;
    entity.opacity = stroke.opacity;
    entity.sequence = stroke.sequence;
    entity.points = inflatePoints(stroke.points);
    entity.createdAt = stroke.createdAt.toISOString();
    return entity;
  }

  static toSerialized(stroke: Stroke): SerializedStroke {
    return StrokeEntity.fromModel(stroke);
  }
}
