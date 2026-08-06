import { ApiProperty } from '@nestjs/swagger';
import type { RoomSnapshot } from '@prisma/client';

import type { SerializedStroke } from '../../../shared/types/drawing.types';
import { StrokeEntity } from './stroke.entity';

export class BoardStateEntity {
  @ApiProperty({ format: 'uuid' })
  roomId!: string;

  @ApiProperty({ type: () => [StrokeEntity] })
  strokes!: SerializedStroke[];

  @ApiProperty({ example: 128, description: 'Highest sequence contained in `strokes` — use as a sync cursor' })
  sequence!: number;

  @ApiProperty({ format: 'uuid', nullable: true })
  snapshotId!: string | null;

  @ApiProperty({ example: true, description: 'Whether the state was assembled from a snapshot plus a delta' })
  fromSnapshot!: boolean;
}

export class BoardDeltaEntity {
  @ApiProperty({ format: 'uuid' })
  roomId!: string;

  @ApiProperty({ type: () => [StrokeEntity] })
  strokes!: SerializedStroke[];

  @ApiProperty({ example: 140 })
  sequence!: number;

  @ApiProperty({ type: [String], format: 'uuid', description: 'Strokes removed since the requested sequence' })
  removedStrokeIds!: string[];
}

/** Snapshot metadata. The payload itself is deliberately omitted — it can be
 *  megabytes, and clients that want the content should read the board state. */
export class SnapshotEntity {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  roomId!: string;

  @ApiProperty({ example: 128 })
  sequence!: number;

  @ApiProperty({ example: 340 })
  strokeCount!: number;

  @ApiProperty({ example: 182_344 })
  sizeBytes!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  static fromModel(snapshot: RoomSnapshot): SnapshotEntity {
    const entity = new SnapshotEntity();
    entity.id = snapshot.id;
    entity.roomId = snapshot.roomId;
    entity.sequence = snapshot.sequence;
    entity.strokeCount = snapshot.strokeCount;
    entity.sizeBytes = snapshot.sizeBytes;
    entity.createdAt = snapshot.createdAt.toISOString();
    return entity;
  }
}
