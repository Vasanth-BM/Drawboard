import { Controller, DefaultValuePipe, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';

import {
  ApiEnvelopeResponse,
  ApiStandardErrors,
} from '../../common/decorators/api-standard-responses.decorator';
import { ErrorResponseDto } from '../../shared/dto/error-response.dto';
import { RoomService } from '../room/room.service';
import { DrawingService } from './drawing.service';
import { BoardDeltaEntity, BoardStateEntity, SnapshotEntity } from './entities/board-state.entity';
import { SnapshotService } from './snapshot.service';

/**
 * Read/export surface for board contents.
 *
 * The live path is WebSocket; these endpoints exist for the cases sockets are
 * bad at — server-side rendering a preview, exporting a board, debugging a
 * desynchronised client, or driving an integration test without a socket.
 */
@ApiTags('drawing')
@ApiStandardErrors()
@Controller('rooms/:id')
export class DrawingController {
  constructor(
    private readonly drawingService: DrawingService,
    private readonly snapshotService: SnapshotService,
    private readonly roomService: RoomService,
  ) {}

  @Get('strokes')
  @ApiOperation({
    summary: 'Fetch the current board state',
    description:
      'Returns every visible stroke, seeded from the most recent snapshot when one exists. Vector data only — this API never returns rasterised images.',
  })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(BoardStateEntity, { description: 'Board state' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async getBoardState(@Param('id') id: string): Promise<BoardStateEntity> {
    const room = await this.roomService.getRoomOrThrow(id);
    const state = await this.drawingService.getBoardState(room.id);
    return { roomId: room.id, ...state };
  }

  @Get('strokes/delta')
  @ApiOperation({
    summary: 'Fetch strokes added or removed since a sequence',
    description: 'The HTTP equivalent of the `sync-request` socket event.',
  })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiQuery({ name: 'since', required: false, example: 0 })
  @ApiEnvelopeResponse(BoardDeltaEntity, { description: 'Board delta' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async getBoardDelta(
    @Param('id') id: string,
    @Query('since', new DefaultValuePipe(0), ParseIntPipe) since: number,
  ): Promise<BoardDeltaEntity> {
    const room = await this.roomService.getRoomOrThrow(id);
    const delta = await this.drawingService.getBoardDelta(room.id, Math.max(0, since));
    return { roomId: room.id, ...delta };
  }

  @Get('snapshots')
  @ApiOperation({ summary: 'List a room’s snapshots, newest first' })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(SnapshotEntity, { isArray: true, description: 'Snapshots' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async listSnapshots(@Param('id') id: string): Promise<SnapshotEntity[]> {
    const room = await this.roomService.getRoomOrThrow(id);
    const snapshots = await this.snapshotService.listForRoom(room.id);
    return snapshots.map((snapshot) => SnapshotEntity.fromModel(snapshot));
  }

  @Post('snapshots')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Force a snapshot now',
    description:
      'Bypasses the scheduler’s "enough new strokes" heuristic. Useful before archiving a board or in tests.',
  })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(SnapshotEntity, {
    status: HttpStatus.CREATED,
    description: 'Snapshot created (null when the board is empty)',
  })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async createSnapshot(@Param('id') id: string): Promise<SnapshotEntity | null> {
    const room = await this.roomService.getRoomOrThrow(id);
    const result = await this.snapshotService.createSnapshot(room.id, true);
    return result.snapshot ? SnapshotEntity.fromModel(result.snapshot) : null;
  }
}
