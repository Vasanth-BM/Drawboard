import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

import { HEX_COLOR_PATTERN } from '../../../common/utils/color.util';
import type { DrawingToolName, StrokeStyleInput } from '../../../shared/types/drawing.types';

export enum DrawingToolDto {
  PENCIL = 'PENCIL',
  ERASER = 'ERASER',
  HIGHLIGHTER = 'HIGHLIGHTER',
}

/** Style envelope shared by `draw-start` and `draw-end`. */
export class StrokeStyleDto implements StrokeStyleInput {
  @ApiProperty({ enum: DrawingToolDto, example: DrawingToolDto.PENCIL })
  @IsEnum(DrawingToolDto)
  tool!: DrawingToolName;

  @ApiProperty({ example: '#111827', description: 'Hex colour (#RGB, #RRGGBB or #RRGGBBAA)' })
  @IsString()
  @Matches(HEX_COLOR_PATTERN, { message: 'color must be a hex colour such as #111827' })
  color!: string;

  @ApiProperty({ example: 4, minimum: 0.5, maximum: 500 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.5)
  // The hard ceiling here is a sanity bound; the *effective* limit comes from
  // MAX_BRUSH_SIZE and is enforced in DrawingService, because it is tunable per
  // deployment and a DTO decorator cannot read configuration.
  @Max(500)
  brushSize!: number;

  @ApiPropertyOptional({ example: 1, minimum: 0.05, maximum: 1, default: 1 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0.05)
  @Max(1)
  opacity?: number;
}
