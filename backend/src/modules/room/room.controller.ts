import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import {
  ApiEnvelopeResponse,
  ApiStandardErrors,
} from '../../common/decorators/api-standard-responses.decorator';
import { ErrorResponseDto } from '../../shared/dto/error-response.dto';
import { UserEntity } from '../users/entities/user.entity';
import { CreateRoomDto } from './dto/create-room.dto';
import { DeleteRoomQueryDto } from './dto/delete-room.dto';
import { JoinRoomDto } from './dto/join-room.dto';
import { LeaveRoomDto } from './dto/leave-room.dto';
import {
  DeleteRoomResponseEntity,
  JoinRoomResponseEntity,
  LeaveRoomResponseEntity,
} from './entities/join-room-response.entity';
import { ParticipantEntity } from './entities/participant.entity';
import { RoomEntity } from './entities/room.entity';
import { RoomService } from './room.service';

/**
 * Room REST surface.
 *
 * Controllers here do exactly three things: bind HTTP to a DTO, call one
 * service method, and map the result to an entity. Every rule — capacity,
 * passwords, ownership, code allocation — lives in `RoomService`, so the same
 * behaviour is guaranteed when the WebSocket gateway performs the same action.
 */
@ApiTags('rooms')
@ApiStandardErrors()
@Controller('rooms')
export class RoomController {
  constructor(private readonly roomService: RoomService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  // Room creation is the most abusable endpoint (it writes rows and burns
  // codes), so it gets a tighter budget than the global default.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create a room',
    description: 'Creates a board and returns its shareable 6–8 character code.',
  })
  @ApiEnvelopeResponse(RoomEntity, { status: HttpStatus.CREATED, description: 'Room created' })
  async create(@Body() dto: CreateRoomDto): Promise<RoomEntity> {
    const room = await this.roomService.create(dto);
    return RoomEntity.fromModel(room, true);
  }

  @Get()
  @ApiOperation({ summary: 'List public rooms', description: 'PRIVATE rooms are never listed.' })
  @ApiQuery({ name: 'skip', required: false, example: 0 })
  @ApiQuery({ name: 'take', required: false, example: 20 })
  @ApiEnvelopeResponse(RoomEntity, { isArray: true, description: 'Public rooms, most recent first' })
  listPublic(
    @Query('skip', new DefaultValuePipe(0), ParseIntPipe) skip: number,
    @Query('take', new DefaultValuePipe(20), ParseIntPipe) take: number,
  ): Promise<RoomEntity[]> {
    return this.roomService.listPublic(skip, take);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Fetch a room',
    description: 'The `:id` path parameter accepts either the room UUID or its join code.',
  })
  @ApiParam({ name: 'id', description: 'Room UUID or join code', example: 'AB12CD' })
  @ApiEnvelopeResponse(RoomEntity, { description: 'The room, including its participants' })
  @ApiNotFoundResponse({ description: 'Room does not exist or has expired', type: ErrorResponseDto })
  findOne(@Param('id') id: string): Promise<RoomEntity> {
    return this.roomService.findOne(id);
  }

  @Get(':id/participants')
  @ApiOperation({ summary: 'List the currently connected participants of a room' })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(ParticipantEntity, { isArray: true, description: 'Active participants' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async listParticipants(@Param('id') id: string): Promise<ParticipantEntity[]> {
    const room = await this.roomService.getRoomOrThrow(id);
    return this.roomService.getActiveParticipants(room.id);
  }

  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Join a room',
    description:
      'Registers membership and resolves the caller identity. Live presence is established separately by the WebSocket `join-room` event.',
  })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(JoinRoomResponseEntity, { description: 'Joined' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  @ApiUnauthorizedResponse({ description: 'Incorrect room password', type: ErrorResponseDto })
  @ApiConflictResponse({ description: 'Room is full', type: ErrorResponseDto })
  async join(@Param('id') id: string, @Body() dto: JoinRoomDto): Promise<JoinRoomResponseEntity> {
    const result = await this.roomService.join(id, dto);

    return {
      room: RoomEntity.fromModel(result.room),
      participant: ParticipantEntity.fromModel(result.participant),
      participants: result.participants.map((p) => ParticipantEntity.fromModel(p)),
      you: UserEntity.fromModel(result.participant.user!),
    };
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Leave a room' })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(LeaveRoomResponseEntity, { description: 'Left' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async leave(@Param('id') id: string, @Body() dto: LeaveRoomDto): Promise<LeaveRoomResponseEntity> {
    const { roomId, participantId } = await this.roomService.leave(id, dto.userId);
    return { roomId, participantId, left: true };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete a room',
    description:
      'Permanently removes the room together with its participants, strokes and snapshots, in a single transaction.',
  })
  @ApiParam({ name: 'id', description: 'Room UUID or join code' })
  @ApiEnvelopeResponse(DeleteRoomResponseEntity, { description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'Room does not exist', type: ErrorResponseDto })
  async remove(
    @Param('id') id: string,
    @Query() query: DeleteRoomQueryDto,
  ): Promise<DeleteRoomResponseEntity> {
    const { id: roomId, code } = await this.roomService.remove(id, query.userId);
    return { id: roomId, code, deleted: true };
  }
}
