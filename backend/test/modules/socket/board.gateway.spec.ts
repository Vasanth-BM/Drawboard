import { Test, type TestingModule } from '@nestjs/testing';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';

import { AppConfigService } from '@app/config/app-config.service';
import { RealtimeEventBus } from '@app/shared/events/realtime-event-bus';
import { ServerEvent, type SocketData } from '@app/shared/types/socket-events';
import { AuthService } from '@app/modules/auth/auth.service';
import type { DrawEndDto, DrawMoveDto, DrawStartDto } from '@app/modules/drawing/dto/draw.dto';
import { DrawingService } from '@app/modules/drawing/drawing.service';
import { RoomService } from '@app/modules/room/room.service';
import { UsersService } from '@app/modules/users/users.service';
import { BoardGateway } from '@app/modules/socket/board.gateway';
import type { JoinRoomWsDto } from '@app/modules/socket/dto/join-room.ws.dto';
import { ActiveStrokeRegistry } from '@app/modules/socket/services/active-stroke.registry';
import { PresenceService } from '@app/modules/socket/services/presence.service';

const ROOM_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const STROKE_ID = '44444444-4444-4444-8444-444444444444';

/** Minimal stand-in for a Socket.IO socket, recording what was emitted. */
const createSocket = (overrides: Partial<SocketData> = {}) => {
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const broadcast: Array<{ room: string; event: string; payload: unknown }> = [];

  const socket = {
    id: 'socket-1',
    recovered: false,
    conn: { transport: { name: 'websocket' } },
    data: {
      userId: USER_ID,
      displayName: 'Ada',
      color: '#4F46E5',
      roomId: ROOM_ID,
      roomCode: 'AB12CD',
      participantId: 'p1',
      connectedAt: Date.now(),
      authUserId: null,
      ...overrides,
    } as SocketData,
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return true;
    },
    to: (room: string) => ({
      emit: (event: string, payload: unknown) => {
        broadcast.push({ room, event, payload });
        return true;
      },
    }),
    join: jest.fn().mockResolvedValue(undefined),
    leave: jest.fn().mockResolvedValue(undefined),
  };

  return { socket, emitted, broadcast };
};

describe('BoardGateway', () => {
  let gateway: BoardGateway;
  let roomService: jest.Mocked<RoomService>;
  let drawingService: jest.Mocked<DrawingService>;
  let activeStrokes: ActiveStrokeRegistry;
  let serverBroadcast: Array<{ room: string; event: string; payload: unknown }>;

  beforeEach(async () => {
    serverBroadcast = [];

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BoardGateway,
        ActiveStrokeRegistry,
        PresenceService,
        RealtimeEventBus,
        {
          provide: RoomService,
          useValue: {
            join: jest.fn(),
            leave: jest.fn().mockResolvedValue({ roomId: ROOM_ID, participantId: 'p1' }),
            releaseSocket: jest.fn().mockResolvedValue([]),
            reassignSocket: jest.fn().mockResolvedValue(undefined),
            updateCursor: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: DrawingService,
          useValue: {
            persistStroke: jest.fn(),
            getBoardState: jest.fn().mockResolvedValue({
              strokes: [],
              sequence: 0,
              snapshotId: null,
              fromSnapshot: false,
            }),
            getBoardDelta: jest.fn().mockResolvedValue({
              strokes: [],
              sequence: 0,
              removedStrokeIds: [],
            }),
            undo: jest.fn().mockResolvedValue({ strokeId: STROKE_ID }),
            redo: jest.fn().mockResolvedValue({ stroke: { id: STROKE_ID, points: [] } }),
            erase: jest.fn().mockResolvedValue({ strokeIds: [STROKE_ID] }),
            clearBoard: jest.fn().mockResolvedValue({ clearedStrokeIds: [STROKE_ID] }),
          },
        },
        { provide: UsersService, useValue: { touch: jest.fn().mockResolvedValue(undefined) } },
        { provide: AuthService, useValue: { tryVerifyToken: jest.fn().mockReturnValue(null) } },
        // The gateway carries `@UseGuards(WsThrottlerGuard)` at class level, so
        // Nest instantiates that guard when building the module — which drags
        // in its own AppConfigService dependency.
        {
          provide: AppConfigService,
          useValue: { throttle: { wsEventsPerSecond: 240 } },
        },
        {
          provide: WINSTON_MODULE_PROVIDER,
          useValue: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
        },
      ],
    }).compile();

    gateway = module.get(BoardGateway);
    roomService = module.get(RoomService);
    drawingService = module.get(DrawingService);
    activeStrokes = module.get(ActiveStrokeRegistry);

    // Stand-in server: records room broadcasts and reports no other sockets.
    Reflect.set(gateway, 'server', {
      to: (room: string) => ({
        emit: (event: string, payload: unknown) => serverBroadcast.push({ room, event, payload }),
      }),
      in: () => ({
        emit: () => undefined,
        fetchSockets: async () => [],
        socketsLeave: () => undefined,
      }),
      use: jest.fn(),
    });
  });

  // -------------------------------------------------------------------------
  // Connection
  // -------------------------------------------------------------------------

  describe('handleConnection', () => {
    it('sends a connection status and seeds an unjoined identity bag', () => {
      const { socket, emitted } = createSocket();
      socket.data = {} as SocketData;

      gateway.handleConnection(socket as never);

      expect(emitted[0].event).toBe(ServerEvent.CONNECTION_STATUS);
      expect(socket.data.roomId).toBeNull();
      expect(socket.data.userId).toBe('');
    });

    it('preserves an identity proven by the handshake middleware', () => {
      const { socket } = createSocket();
      socket.data = { authUserId: 'verified-user' } as unknown as SocketData;

      gateway.handleConnection(socket as never);

      expect(socket.data.authUserId).toBe('verified-user');
    });
  });

  // -------------------------------------------------------------------------
  // Join
  // -------------------------------------------------------------------------

  describe('handleJoinRoom', () => {
    beforeEach(() => {
      roomService.join.mockResolvedValue({
        room: {
          id: ROOM_ID,
          code: 'AB12CD',
          name: 'Board',
          visibility: 'PUBLIC',
          passwordHash: null,
          maxParticipants: 50,
          ownerId: USER_ID,
          strokeSequence: 0,
          lastActivityAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          participants: [],
        },
        participant: {
          id: 'p1',
          userId: USER_ID,
          role: 'EDITOR',
          isActive: true,
          joinedAt: new Date(),
          user: { id: USER_ID, displayName: 'Ada', color: '#4F46E5', isAnonymous: true },
        },
        participants: [],
        isNewParticipant: true,
      } as never);
    });

    it('emits room state, then the board, then announces the arrival', async () => {
      const { socket, emitted, broadcast } = createSocket({ roomId: null });

      await gateway.handleJoinRoom(socket as never, { roomCode: 'AB12CD' } as JoinRoomWsDto);

      // Order matters: a client must know who it is before it receives strokes.
      expect(emitted.map((e) => e.event)).toEqual([
        ServerEvent.ROOM_STATE,
        ServerEvent.DRAWING_STATE,
        ServerEvent.CONNECTION_STATUS,
      ]);
      expect(broadcast[0].event).toBe(ServerEvent.USER_JOINED);
    });

    it('records the resolved identity on the socket', async () => {
      const { socket } = createSocket({ roomId: null, userId: '' });

      await gateway.handleJoinRoom(socket as never, { roomCode: 'AB12CD' } as JoinRoomWsDto);

      expect(socket.data.userId).toBe(USER_ID);
      expect(socket.data.roomId).toBe(ROOM_ID);
      expect(socket.join).toHaveBeenCalledWith(ROOM_ID);
    });

    it('prefers a verified handshake identity over a self-declared one', async () => {
      const { socket } = createSocket({ roomId: null, authUserId: 'verified-user' });

      await gateway.handleJoinRoom(socket as never, {
        roomCode: 'AB12CD',
        userId: 'claimed-by-client',
      } as JoinRoomWsDto);

      expect(roomService.join).toHaveBeenCalledWith(
        'AB12CD',
        expect.objectContaining({ userId: 'verified-user' }),
        'socket-1',
      );
    });

    it('leaves the previous room before joining another', async () => {
      const { socket } = createSocket({ roomId: 'old-room' });

      await gateway.handleJoinRoom(socket as never, { roomCode: 'AB12CD' } as JoinRoomWsDto);

      expect(roomService.leave).toHaveBeenCalledWith('old-room', USER_ID);
    });
  });

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  describe('drawing lifecycle', () => {
    it('relays draw-start to peers without touching the database', () => {
      const { socket, broadcast } = createSocket();

      gateway.handleDrawStart(socket as never, {
        strokeId: STROKE_ID,
        roomId: ROOM_ID,
        tool: 'PENCIL',
        color: '#111827',
        brushSize: 4,
        opacity: 1,
        point: { x: 1, y: 2 },
      } as DrawStartDto);

      expect(broadcast[0]).toMatchObject({
        room: ROOM_ID,
        event: ServerEvent.DRAW_START,
        payload: { strokeId: STROKE_ID, userId: USER_ID },
      });
      expect(drawingService.persistStroke).not.toHaveBeenCalled();
      expect(activeStrokes.isActive(STROKE_ID)).toBe(true);
    });

    it('attributes the stroke to the server-side identity, ignoring the payload', () => {
      const { socket, broadcast } = createSocket();

      gateway.handleDrawStart(socket as never, {
        strokeId: STROKE_ID,
        roomId: ROOM_ID,
        tool: 'PENCIL',
        color: '#111827',
        brushSize: 4,
        point: { x: 0, y: 0 },
      } as DrawStartDto);

      expect((broadcast[0].payload as { userId: string }).userId).toBe(USER_ID);
    });

    it('ignores draw-move for a stroke this socket never started', () => {
      const { socket, broadcast } = createSocket();

      gateway.handleDrawMove(socket as never, {
        strokeId: 'never-started',
        roomId: ROOM_ID,
        points: [{ x: 1, y: 1 }],
      } as DrawMoveDto);

      expect(broadcast).toHaveLength(0);
    });

    it('relays draw-move for a live stroke', () => {
      const { socket, broadcast } = createSocket();
      activeStrokes.start({ strokeId: STROKE_ID, roomId: ROOM_ID, userId: USER_ID, socketId: 'socket-1' });

      gateway.handleDrawMove(socket as never, {
        strokeId: STROKE_ID,
        roomId: ROOM_ID,
        points: [{ x: 1, y: 1 }],
      } as DrawMoveDto);

      expect(broadcast[0].event).toBe(ServerEvent.DRAW_MOVE);
    });

    it('persists on draw-end and broadcasts the sequence without the geometry', async () => {
      const { socket, emitted, broadcast } = createSocket();
      drawingService.persistStroke.mockResolvedValue({
        stroke: {} as never,
        serialized: {
          id: STROKE_ID,
          sequence: 7,
          createdAt: '2026-01-01T00:00:00.000Z',
          points: [{ x: 1, y: 1 }],
        } as never,
      });

      await gateway.handleDrawEnd(socket as never, {
        strokeId: STROKE_ID,
        roomId: ROOM_ID,
        tool: 'PENCIL',
        color: '#111827',
        brushSize: 4,
        points: [{ x: 1, y: 1 }],
      } as DrawEndDto);

      // Peers already streamed the points; resending them would double the
      // bandwidth cost of every stroke.
      expect(broadcast[0].payload).not.toHaveProperty('points');
      expect(broadcast[0].payload).toMatchObject({ sequence: 7 });
      // The author needs the sequence too — it is their sync cursor.
      expect(emitted[0].payload).toMatchObject({ sequence: 7 });
    });
  });

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------

  describe('history', () => {
    it('broadcasts undo to the whole room, including the author', async () => {
      const { socket } = createSocket();

      await gateway.handleUndo(socket as never, { roomId: ROOM_ID } as never);

      // Sent via `server.to` (everyone) rather than `client.to` (peers only):
      // the server chooses which stroke was undone, so the author must follow.
      expect(serverBroadcast).toContainEqual({
        room: ROOM_ID,
        event: ServerEvent.UNDO,
        payload: { roomId: ROOM_ID, userId: USER_ID, strokeId: STROKE_ID },
      });
    });

    it('scopes undo to the connected user', async () => {
      const { socket } = createSocket();

      await gateway.handleUndo(socket as never, { roomId: ROOM_ID } as never);

      expect(drawingService.undo).toHaveBeenCalledWith(ROOM_ID, USER_ID);
    });

    it('broadcasts redo with the full stroke', async () => {
      const { socket } = createSocket();

      await gateway.handleRedo(socket as never, { roomId: ROOM_ID } as never);

      expect(serverBroadcast[0].event).toBe(ServerEvent.REDO);
      expect(serverBroadcast[0].payload).toHaveProperty('stroke');
    });

    it('broadcasts a board clear with the removed ids', async () => {
      const { socket } = createSocket();

      await gateway.handleClearBoard(socket as never, { roomId: ROOM_ID } as never);

      expect(serverBroadcast[0]).toMatchObject({
        event: ServerEvent.CLEAR_BOARD,
        payload: { clearedStrokeIds: [STROKE_ID] },
      });
    });

    it('stays silent when an erase removed nothing', async () => {
      const { socket } = createSocket();
      drawingService.erase.mockResolvedValue({ strokeIds: [] });

      await gateway.handleErase(socket as never, { roomId: ROOM_ID, strokeIds: ['x'] } as never);

      expect(serverBroadcast).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // Presence + sync
  // -------------------------------------------------------------------------

  describe('cursor updates', () => {
    it('broadcasts to peers with the server-held name and colour', () => {
      const { socket, broadcast } = createSocket();

      gateway.handleCursorUpdate(socket as never, { roomId: ROOM_ID, x: 5, y: 6 } as never);

      expect(broadcast[0].payload).toMatchObject({
        userId: USER_ID,
        displayName: 'Ada',
        color: '#4F46E5',
        x: 5,
        y: 6,
        visible: true,
      });
    });

    it('persists the cursor at a fraction of the broadcast rate', () => {
      const { socket } = createSocket();

      for (let i = 0; i < 50; i += 1) {
        gateway.handleCursorUpdate(socket as never, { roomId: ROOM_ID, x: i, y: i } as never);
      }

      // 50 broadcasts, at most one write.
      expect(roomService.updateCursor.mock.calls.length).toBeLessThanOrEqual(1);
    });
  });

  describe('sync-request', () => {
    it('answers the requesting socket only', async () => {
      const { socket, emitted, broadcast } = createSocket();

      await gateway.handleSyncRequest(socket as never, { roomId: ROOM_ID, sinceSequence: 3 } as never);

      expect(emitted[0].event).toBe(ServerEvent.SYNC_RESPONSE);
      expect(broadcast).toHaveLength(0);
      expect(drawingService.getBoardDelta).toHaveBeenCalledWith(ROOM_ID, 3);
    });
  });

  describe('heartbeat', () => {
    it('echoes the client timestamp so it can compute round-trip time', () => {
      const { socket, emitted } = createSocket();
      const sentAt = Date.now() - 25;

      gateway.handleHeartbeat(socket as never, { sentAt } as never);

      expect(emitted[0].event).toBe(ServerEvent.CONNECTION_STATUS);
      expect(emitted[0].payload).toMatchObject({ sentAt, status: 'authenticated' });
    });
  });

  // -------------------------------------------------------------------------
  // Disconnect
  // -------------------------------------------------------------------------

  describe('handleDisconnect', () => {
    it('cancels strokes the client abandoned mid-draw', async () => {
      const { socket, broadcast } = createSocket();
      activeStrokes.start({ strokeId: STROKE_ID, roomId: ROOM_ID, userId: USER_ID, socketId: 'socket-1' });

      await gateway.handleDisconnect(socket as never);

      // Peers hold a half-drawn stroke that will never be committed, and no
      // future resync would remove it — it was never persisted.
      expect(broadcast[0]).toMatchObject({
        event: ServerEvent.ERASE,
        payload: { strokeIds: [STROKE_ID] },
      });
    });

    it('announces departure when no other socket of this user remains', async () => {
      const { socket, broadcast } = createSocket();

      await gateway.handleDisconnect(socket as never);

      expect(broadcast.some((b) => b.event === ServerEvent.USER_LEFT)).toBe(true);
      expect(roomService.releaseSocket).toHaveBeenCalledWith('socket-1');
    });

    it('hands the membership to a surviving tab instead of announcing a departure', async () => {
      const { socket, broadcast } = createSocket();

      Reflect.set(gateway, 'server', {
        to: () => ({ emit: () => undefined }),
        in: () => ({
          emit: () => undefined,
          fetchSockets: async () => [{ id: 'socket-2', data: { userId: USER_ID } }],
          socketsLeave: () => undefined,
        }),
        use: jest.fn(),
      });

      await gateway.handleDisconnect(socket as never);

      expect(roomService.reassignSocket).toHaveBeenCalledWith(ROOM_ID, USER_ID, 'socket-2');
      expect(broadcast.some((b) => b.event === ServerEvent.USER_LEFT)).toBe(false);
    });

    it('never throws, even when cleanup fails', async () => {
      const { socket } = createSocket();
      roomService.releaseSocket.mockRejectedValue(new Error('database down'));

      // An unhandled rejection here would take the whole process down over a
      // bookkeeping failure for a client that has already gone.
      await expect(gateway.handleDisconnect(socket as never)).resolves.toBeUndefined();
    });
  });
});
