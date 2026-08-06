import { Inject, UseFilters, UseGuards, UsePipes } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { Server, Socket } from 'socket.io';
import type { Logger } from 'winston';

import {
  BOARD_NAMESPACE,
  SOCKET_MAX_HTTP_BUFFER_SIZE,
  SOCKET_PING_INTERVAL_MS,
  SOCKET_PING_TIMEOUT_MS,
} from '../../common/constants/app.constants';
import { WsExceptionFilter } from '../../common/filters/ws-exception.filter';
import { WsInRoomGuard } from '../../common/guards/ws-in-room.guard';
import { WsThrottlerGuard } from '../../common/guards/ws-throttler.guard';
import { WsValidationPipe } from '../../common/pipes/ws-validation.pipe';
import { RealtimeEventBus } from '../../shared/events/realtime-event-bus';
import {
  ClientEvent,
  ServerEvent,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SocketData,
} from '../../shared/types/socket-events';
import {
  ClearBoardDto,
  CursorUpdateDto,
  EraseDto,
  HeartbeatDto,
  LeaveRoomWsDto,
  RedoDto,
  SyncRequestDto,
  UndoDto,
} from '../drawing/dto/board-action.dto';
import { AuthService } from '../auth/auth.service';
import { DrawEndDto, DrawMoveDto, DrawStartDto } from '../drawing/dto/draw.dto';
import { DrawingService } from '../drawing/drawing.service';
import { ParticipantEntity } from '../room/entities/participant.entity';
import { RoomEntity } from '../room/entities/room.entity';
import { RoomService } from '../room/room.service';
import { UserEntity } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { JoinRoomWsDto } from './dto/join-room.ws.dto';
import { ActiveStrokeRegistry } from './services/active-stroke.registry';
import { PresenceService } from './services/presence.service';

type BoardServer = Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>;
type BoardSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

/**
 * The realtime board gateway.
 *
 * Design rules this file follows without exception:
 *
 *  * **No business logic here.** Every handler validates, delegates to a domain
 *    service, then broadcasts. The gateway knows about transport concerns —
 *    rooms, sockets, fan-out — and nothing else.
 *  * **One handler per event.** No dispatch switch, no shared "handleDrawing"
 *    catch-all: each event's contract is visible in its own signature.
 *  * **The server never trusts a payload.** `WsValidationPipe` shape-checks it,
 *    `WsInRoomGuard` proves membership, and the *server's* copy of the identity
 *    (`socket.data`) is used for attribution — never a `userId` from the wire.
 *
 * CORS is configured from `CLIENT_URL` at bootstrap in `main.ts`; the decorator
 * cannot read configuration because it is evaluated at class-definition time.
 */
@WebSocketGateway({
  namespace: BOARD_NAMESPACE,
  pingInterval: SOCKET_PING_INTERVAL_MS,
  pingTimeout: SOCKET_PING_TIMEOUT_MS,
  maxHttpBufferSize: SOCKET_MAX_HTTP_BUFFER_SIZE,
  // WebSocket first, long-polling as the fallback for hostile networks.
  transports: ['websocket', 'polling'],
  // Socket.IO's own reconnection buffer: on a brief drop the client resumes the
  // same session instead of re-running join + full board replay.
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000,
    skipMiddlewares: false,
  },
})
@UseFilters(WsExceptionFilter)
@UsePipes(WsValidationPipe)
@UseGuards(WsThrottlerGuard)
export class BoardGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private server!: BoardServer;

  constructor(
    private readonly roomService: RoomService,
    private readonly drawingService: DrawingService,
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly presence: PresenceService,
    private readonly activeStrokes: ActiveStrokeRegistry,
    private readonly eventBus: RealtimeEventBus,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  afterInit(): void {
    this.registerAuthMiddleware();

    // A room the domain layer destroyed must not leave clients drawing into the
    // void; forward the domain event to whoever is still connected.
    this.eventBus.on('room.closed').subscribe(({ roomId, reason }) => {
      this.server.to(roomId).emit(ServerEvent.ROOM_CLOSED, { roomId, reason });
      this.server.in(roomId).socketsLeave(roomId);
    });

    this.logger.info('board gateway initialised', {
      context: 'BoardGateway',
      namespace: BOARD_NAMESPACE,
    });
  }

  /**
   * Optional handshake authentication.
   *
   * A token is *not* required — the product must work for a first-time visitor
   * who has none. When one is present and valid, the identity it proves is
   * recorded on the socket and wins over anything the client later claims in
   * `join-room`; that is what stops a client from drawing as somebody else by
   * simply sending their `userId`.
   *
   * An invalid token is treated as no token rather than as a rejection: the
   * usual cause is an expired session, and the right outcome there is a fresh
   * anonymous identity, not a connection failure.
   */
  private registerAuthMiddleware(): void {
    this.server.use((socket, next) => {
      const handshake = socket.handshake;
      const raw =
        (handshake.auth?.token as string | undefined) ??
        (handshake.headers?.authorization as string | undefined);

      const token = raw?.toLowerCase().startsWith('bearer ') ? raw.slice(7) : raw;
      const payload = this.authService.tryVerifyToken(token);

      socket.data = { ...(socket.data ?? {}), authUserId: payload?.sub ?? null } as SocketData;
      next();
    });
  }

  handleConnection(client: BoardSocket): void {
    this.presence.registerConnection();

    // Seed the identity bag immediately. Every handler can then assume
    // `socket.data` exists, and the pre-join state is explicit rather than
    // a set of `undefined` checks scattered around. `authUserId` is preserved:
    // the handshake middleware ran before this hook.
    client.data = {
      userId: '',
      displayName: '',
      color: '',
      roomId: null,
      roomCode: null,
      participantId: null,
      connectedAt: Date.now(),
      authUserId: client.data?.authUserId ?? null,
    };

    client.emit(ServerEvent.CONNECTION_STATUS, {
      status: 'connected',
      socketId: client.id,
      serverTime: Date.now(),
    });

    this.logger.info('socket connected', {
      context: 'BoardGateway',
      socketId: client.id,
      recovered: client.recovered,
      transport: client.conn.transport.name,
      connections: this.presence.getMetrics().connections,
    });
  }

  async handleDisconnect(client: BoardSocket): Promise<void> {
    this.presence.registerDisconnect();

    const { userId, roomId } = client.data;

    // 1. Cancel anything the client was mid-way through drawing, so peers do
    //    not keep a phantom stroke that will never be committed.
    for (const stroke of this.activeStrokes.releaseSocket(client.id)) {
      client.to(stroke.roomId).emit(ServerEvent.ERASE, {
        roomId: stroke.roomId,
        userId: stroke.userId,
        strokeIds: [stroke.strokeId],
      });
    }

    // 2. Release membership and announce departure — unless this identity still
    //    holds another socket in the room (a second tab), in which case the row
    //    is handed to a survivor and nobody is told anything.
    try {
      if (roomId && userId) {
        this.presence.removeFromRoom(roomId, client.id);

        const survivor = await this.findSurvivingSocket(roomId, userId, client.id);

        if (survivor) {
          await this.roomService.reassignSocket(roomId, userId, survivor);
        } else {
          await this.roomService.releaseSocket(client.id);
          this.presence.forgetCursor(roomId, userId);

          client.to(roomId).emit(ServerEvent.USER_LEFT, {
            roomId,
            userId,
            participantId: client.data.participantId ?? '',
            activeParticipantCount: await this.countActiveParticipants(roomId),
          });
        }
      } else {
        // Never joined, or the room is unknown — still clear any row that might
        // reference this socket so a crash cannot leave a ghost participant.
        await this.roomService.releaseSocket(client.id);
      }
    } catch (error) {
      // Never rethrow from a disconnect handler: there is no client left to
      // receive the error, and an unhandled rejection would take the process
      // down over a bookkeeping failure.
      this.logger.error('disconnect cleanup failed', {
        context: 'BoardGateway',
        socketId: client.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    this.logger.info('socket disconnected', {
      context: 'BoardGateway',
      socketId: client.id,
      userId: userId || undefined,
      roomId: roomId ?? undefined,
      sessionMs: Date.now() - client.data.connectedAt,
      connections: this.presence.getMetrics().connections,
    });
  }

  // -------------------------------------------------------------------------
  // Room membership
  // -------------------------------------------------------------------------

  @SubscribeMessage(ClientEvent.JOIN_ROOM)
  async handleJoinRoom(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() dto: JoinRoomWsDto,
  ): Promise<void> {
    // A socket may only occupy one board; moving between rooms in the same tab
    // must fully release the previous one first.
    if (client.data.roomId) {
      await this.detachFromRoom(client);
    }

    const { room, participant, participants, isNewParticipant } = await this.roomService.join(
      dto.roomCode,
      {
        // A verified handshake identity always wins over a self-declared one.
        userId: client.data.authUserId ?? dto.userId,
        displayName: dto.displayName,
        color: dto.color,
        password: dto.password,
      },
      client.id,
    );

    const user = participant.user!;

    client.data = {
      ...client.data,
      userId: user.id,
      displayName: user.displayName,
      color: user.color,
      roomId: room.id,
      roomCode: room.code,
      participantId: participant.id,
    };

    await client.join(room.id);
    this.presence.addToRoom(room.id, client.id);

    // 1. Who is here and what room is this.
    client.emit(ServerEvent.ROOM_STATE, {
      room: RoomEntity.toPublic(room),
      participants: participants.map((p) => ParticipantEntity.toPublic(p)),
      you: UserEntity.toPublic(user),
    });

    // 2. The board itself — snapshot plus delta, replayed in sequence order.
    const state = await this.drawingService.getBoardState(room.id);
    client.emit(ServerEvent.DRAWING_STATE, {
      roomId: room.id,
      strokes: state.strokes,
      sequence: state.sequence,
      snapshotId: state.snapshotId,
      fromSnapshot: state.fromSnapshot,
    });

    // 3. Tell everyone else. `client.to(...)` excludes the sender, which
    //    already has the full participant list from ROOM_STATE.
    client.to(room.id).emit(ServerEvent.USER_JOINED, {
      roomId: room.id,
      participant: ParticipantEntity.toPublic(participant),
      activeParticipantCount: participants.length,
    });

    client.emit(ServerEvent.CONNECTION_STATUS, {
      status: 'authenticated',
      socketId: client.id,
      serverTime: Date.now(),
      roomId: room.id,
    });

    this.logger.info('socket joined room', {
      context: 'BoardGateway',
      socketId: client.id,
      userId: user.id,
      roomId: room.id,
      roomCode: room.code,
      isNewParticipant,
      strokesReplayed: state.strokes.length,
      fromSnapshot: state.fromSnapshot,
    });
  }

  @SubscribeMessage(ClientEvent.LEAVE_ROOM)
  @UseGuards(WsInRoomGuard)
  async handleLeaveRoom(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() _dto: LeaveRoomWsDto,
  ): Promise<void> {
    await this.detachFromRoom(client);
  }

  /** Shared teardown for an explicit leave and for switching rooms. */
  private async detachFromRoom(client: BoardSocket): Promise<void> {
    const { roomId, userId, participantId } = client.data;
    if (!roomId || !userId) return;

    for (const stroke of this.activeStrokes.releaseSocket(client.id)) {
      client.to(roomId).emit(ServerEvent.ERASE, {
        roomId,
        userId: stroke.userId,
        strokeIds: [stroke.strokeId],
      });
    }

    await client.leave(roomId);
    this.presence.removeFromRoom(roomId, client.id);

    // Same rule as a disconnect: this identity may still have the board open in
    // another tab, and closing one tab must not remove them from the room.
    const survivor = await this.findSurvivingSocket(roomId, userId, client.id);

    if (survivor) {
      await this.roomService.reassignSocket(roomId, userId, survivor);
    } else {
      await this.roomService.leave(roomId, userId);
      this.presence.forgetCursor(roomId, userId);

      this.server.to(roomId).emit(ServerEvent.USER_LEFT, {
        roomId,
        userId,
        participantId: participantId ?? '',
        activeParticipantCount: await this.countActiveParticipants(roomId),
      });
    }

    client.data = { ...client.data, roomId: null, roomCode: null, participantId: null };

    this.logger.info('socket left room', {
      context: 'BoardGateway',
      socketId: client.id,
      userId,
      roomId,
    });
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  @SubscribeMessage(ClientEvent.DRAW_START)
  @UseGuards(WsInRoomGuard)
  handleDrawStart(@ConnectedSocket() client: BoardSocket, @MessageBody() dto: DrawStartDto): void {
    const { userId, roomId } = client.data;

    this.activeStrokes.start({
      strokeId: dto.strokeId,
      roomId: roomId!,
      userId,
      socketId: client.id,
    });

    // Relayed synchronously with no database round trip: the whole point of
    // splitting start/move/end is that peers see ink appear at network latency,
    // not at database latency.
    client.to(roomId!).emit(ServerEvent.DRAW_START, {
      strokeId: dto.strokeId,
      roomId: roomId!,
      userId,
      tool: dto.tool,
      color: dto.color,
      brushSize: dto.brushSize,
      opacity: dto.opacity ?? 1,
      point: dto.point,
    });
  }

  @SubscribeMessage(ClientEvent.DRAW_MOVE)
  @UseGuards(WsInRoomGuard)
  handleDrawMove(@ConnectedSocket() client: BoardSocket, @MessageBody() dto: DrawMoveDto): void {
    const { userId, roomId } = client.data;

    // Ignore points for a stroke this socket never started: either a stale
    // frame arriving after the stroke was abandoned, or a forged id.
    if (!this.activeStrokes.isActive(dto.strokeId)) return;

    this.activeStrokes.appendPoints(dto.strokeId, dto.points.length);

    client.to(roomId!).emit(ServerEvent.DRAW_MOVE, {
      strokeId: dto.strokeId,
      roomId: roomId!,
      userId,
      points: dto.points,
    });
  }

  @SubscribeMessage(ClientEvent.DRAW_END)
  @UseGuards(WsInRoomGuard)
  async handleDrawEnd(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() dto: DrawEndDto,
  ): Promise<void> {
    const { userId, roomId } = client.data;
    this.activeStrokes.finish(dto.strokeId);

    const { serialized } = await this.drawingService.persistStroke(roomId!, userId, dto);

    // Peers already streamed the geometry, so the commit frame carries only the
    // ordering key. Sending the points again would double a stroke's bandwidth.
    client.to(roomId!).emit(ServerEvent.DRAW_END, {
      strokeId: serialized.id,
      roomId: roomId!,
      userId,
      sequence: serialized.sequence,
      createdAt: serialized.createdAt,
    });

    // The author needs the sequence too — it is their sync cursor.
    client.emit(ServerEvent.DRAW_END, {
      strokeId: serialized.id,
      roomId: roomId!,
      userId,
      sequence: serialized.sequence,
      createdAt: serialized.createdAt,
    });
  }

  @SubscribeMessage(ClientEvent.ERASE)
  @UseGuards(WsInRoomGuard)
  async handleErase(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() dto: EraseDto,
  ): Promise<void> {
    const { userId, roomId } = client.data;
    const { strokeIds } = await this.drawingService.erase(roomId!, userId, dto.strokeIds);
    if (strokeIds.length === 0) return;

    this.server.to(roomId!).emit(ServerEvent.ERASE, { roomId: roomId!, userId, strokeIds });
  }

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------

  @SubscribeMessage(ClientEvent.UNDO)
  @UseGuards(WsInRoomGuard)
  async handleUndo(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() _dto: UndoDto,
  ): Promise<void> {
    const { userId, roomId } = client.data;
    const { strokeId } = await this.drawingService.undo(roomId!, userId);

    // Broadcast to the whole room *including* the author: the server decides
    // which stroke was undone, so the author's canvas must follow the server's
    // answer rather than guessing locally.
    this.server.to(roomId!).emit(ServerEvent.UNDO, { roomId: roomId!, userId, strokeId });
  }

  @SubscribeMessage(ClientEvent.REDO)
  @UseGuards(WsInRoomGuard)
  async handleRedo(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() _dto: RedoDto,
  ): Promise<void> {
    const { userId, roomId } = client.data;
    const { stroke } = await this.drawingService.redo(roomId!, userId);

    // Redo carries the full stroke: peers may have already discarded it.
    this.server.to(roomId!).emit(ServerEvent.REDO, { roomId: roomId!, userId, stroke });
  }

  @SubscribeMessage(ClientEvent.CLEAR_BOARD)
  @UseGuards(WsInRoomGuard)
  async handleClearBoard(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() _dto: ClearBoardDto,
  ): Promise<void> {
    const { userId, roomId } = client.data;
    const { clearedStrokeIds } = await this.drawingService.clearBoard(roomId!, userId);

    this.server
      .to(roomId!)
      .emit(ServerEvent.CLEAR_BOARD, { roomId: roomId!, userId, clearedStrokeIds });
  }

  // -------------------------------------------------------------------------
  // Presence + synchronisation
  // -------------------------------------------------------------------------

  @SubscribeMessage(ClientEvent.CURSOR_UPDATE)
  @UseGuards(WsInRoomGuard)
  handleCursorUpdate(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() dto: CursorUpdateDto,
  ): void {
    const { userId, roomId, displayName, color } = client.data;

    client.to(roomId!).emit(ServerEvent.CURSOR_UPDATE, {
      roomId: roomId!,
      userId,
      displayName,
      color,
      x: dto.x,
      y: dto.y,
      visible: dto.visible ?? true,
    });

    // Persisted at a fraction of the broadcast rate — see PresenceService.
    if (this.presence.shouldPersistCursor(roomId!, userId)) {
      void this.roomService.updateCursor(roomId!, userId, dto.x, dto.y).catch(() => undefined);
    }
  }

  @SubscribeMessage(ClientEvent.SYNC_REQUEST)
  @UseGuards(WsInRoomGuard)
  async handleSyncRequest(
    @ConnectedSocket() client: BoardSocket,
    @MessageBody() dto: SyncRequestDto,
  ): Promise<void> {
    const { roomId, userId } = client.data;
    const delta = await this.drawingService.getBoardDelta(roomId!, dto.sinceSequence);

    client.emit(ServerEvent.SYNC_RESPONSE, {
      roomId: roomId!,
      strokes: delta.strokes,
      sequence: delta.sequence,
      removedStrokeIds: delta.removedStrokeIds,
    });

    this.logger.debug('sync served', {
      context: 'BoardGateway',
      socketId: client.id,
      userId,
      roomId,
      sinceSequence: dto.sinceSequence,
      strokes: delta.strokes.length,
      removed: delta.removedStrokeIds.length,
    });
  }

  @SubscribeMessage(ClientEvent.HEARTBEAT)
  handleHeartbeat(@ConnectedSocket() client: BoardSocket, @MessageBody() dto: HeartbeatDto): void {
    // Application-level heartbeat on top of the engine's ping/pong: it measures
    // *handler* latency, which is what actually degrades under load, and keeps
    // intermediaries from idling the connection out.
    client.emit(ServerEvent.CONNECTION_STATUS, {
      status: client.data.roomId ? 'authenticated' : 'connected',
      socketId: client.id,
      serverTime: Date.now(),
      sentAt: dto.sentAt,
      roomId: client.data.roomId ?? undefined,
    });

    if (client.data.userId) {
      void this.usersService.touch(client.data.userId).catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * Counts presence across the whole cluster, not just this node.
   *
   * `server.in(room).fetchSockets()` is adapter-aware: with the Redis adapter
   * it returns sockets held by sibling replicas too, so the number a user sees
   * is correct regardless of which instance they landed on.
   *
   * Counts distinct **users**, not sockets — one person with two tabs open is
   * one participant, and must match what the presence list shows.
   */
  private async countActiveParticipants(roomId: string): Promise<number> {
    try {
      const sockets = await this.server.in(roomId).fetchSockets();
      const userIds = new Set<string>();

      for (const socket of sockets) {
        const data = socket.data as SocketData | undefined;
        if (data?.userId) userIds.add(data.userId);
      }

      return userIds.size;
    } catch {
      return this.presence.localRoomSize(roomId);
    }
  }

  /**
   * Finds another live socket belonging to `userId` in `roomId`.
   *
   * Used to decide whether a disconnect actually means the user left. Socket.IO
   * has already removed the disconnecting socket from its rooms by the time
   * this runs, but it is excluded explicitly rather than relying on that.
   */
  private async findSurvivingSocket(
    roomId: string,
    userId: string,
    excludeSocketId: string,
  ): Promise<string | null> {
    try {
      const sockets = await this.server.in(roomId).fetchSockets();

      for (const socket of sockets) {
        if (socket.id === excludeSocketId) continue;
        if ((socket.data as SocketData | undefined)?.userId === userId) return socket.id;
      }

      return null;
    } catch {
      return null;
    }
  }
}
