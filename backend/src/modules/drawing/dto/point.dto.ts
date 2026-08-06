import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, Max, Min } from 'class-validator';

import type { StrokePointData } from '../../../shared/types/drawing.types';

/**
 * A single sampled input point, in board (world) coordinates.
 *
 * The finite bounds are not cosmetic: without them a client could submit
 * `Infinity` or `1e308`, which would poison every stroke bounding box in the
 * room and break viewport culling for everyone. `@IsNumber` already rejects
 * `NaN`/`Infinity`, and the range caps the usable board size.
 */
export class PointDto implements StrokePointData {
  @ApiProperty({ example: 412.5, minimum: -1_000_000, maximum: 1_000_000 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000)
  @Max(1_000_000)
  x!: number;

  @ApiProperty({ example: 268.25, minimum: -1_000_000, maximum: 1_000_000 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000)
  @Max(1_000_000)
  y!: number;

  @ApiPropertyOptional({
    example: 0.5,
    minimum: 0,
    maximum: 1,
    description: 'Normalised stylus pressure. Defaults to 0.5 for mouse and touch input.',
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  p?: number;
}
