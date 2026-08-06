import { Test, type TestingModule } from '@nestjs/testing';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { Stroke } from '@prisma/client';

import {
  NothingToRedoException,
  NothingToUndoException,
  StrokeLimitExceededException,
} from '@app/common/exceptions/domain.exceptions';
import { AppConfigService } from '@app/config/app-config.service';
import { PrismaService } from '@app/database/prisma/prisma.service';
import { RoomRepository } from '@app/modules/room/room.repository';
import { DrawingService } from '@app/modules/drawing/drawing.service';
import type { DrawEndDto } from '@app/modules/drawing/dto/draw.dto';
import { SnapshotRepository } from '@app/modules/drawing/snapshot.repository';
import { StrokeRepository } from '@app/modules/drawing/stroke.repository';

const ROOM_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
const STROKE_ID = '44444444-4444-4444-8444-444444444444';

const buildStroke = (overrides: Partial<Stroke> = {}): Stroke =>
  ({
    id: STROKE_ID,
    roomId: ROOM_ID,
    userId: USER_ID,
    tool: 'PENCIL',
    color: '#111827',
    brushSize: 4,
    opacity: 1,
    sequence: 1,
    pointCount: 2,
    points: [0, 0, 0.5, 10, 10, 0.5],
    minX: 0,
    minY: 0,
    maxX: 10,
    maxY: 10,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    deletionReason: null,
    ...overrides,
  }) as Stroke;

describe('DrawingService', () => {
  let service: DrawingService;
  let strokeRepository: jest.Mocked<StrokeRepository>;
  let snapshotRepository: jest.Mocked<SnapshotRepository>;
  let roomRepository: jest.Mocked<RoomRepository>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DrawingService,
        {
          provide: StrokeRepository,
          useValue: {
            create: jest.fn(),
            findVisibleByRoom: jest.fn().mockResolvedValue([]),
            findRemovedIds: jest.fn().mockResolvedValue([]),
            findLatestVisibleByUser: jest.fn(),
            findLatestUndoneByUser: jest.fn(),
            softDelete: jest.fn().mockResolvedValue(1),
            softDeleteAllVisible: jest.fn().mockResolvedValue([]),
            restore: jest.fn(),
            purgeRedoStack: jest.fn().mockResolvedValue(0),
            countVisible: jest.fn().mockResolvedValue(0),
            countUndoable: jest.fn().mockResolvedValue(0),
            countRedoable: jest.fn().mockResolvedValue(0),
            createNormalizedPoints: jest.fn().mockResolvedValue(0),
          },
        },
        {
          provide: SnapshotRepository,
          useValue: { findLatest: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: RoomRepository,
          useValue: {
            allocateStrokeSequence: jest.fn().mockResolvedValue(1),
            touchActivity: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            // Run the callback with a stub client so the transaction body is
            // exercised for real rather than mocked away wholesale.
            transaction: jest.fn(async (handler: (tx: unknown) => Promise<unknown>) =>
              handler({
                stroke: { findMany: jest.fn().mockResolvedValue([{ id: STROKE_ID }]) },
              }),
            ),
          },
        },
        {
          provide: AppConfigService,
          useValue: {
            drawing: {
              maxPointsPerStroke: 4000,
              maxStrokesPerRoom: 20_000,
              maxBrushSize: 120,
              normalizeStrokePoints: false,
            },
          },
        },
        {
          provide: WINSTON_MODULE_PROVIDER,
          useValue: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(DrawingService);
    strokeRepository = module.get(StrokeRepository);
    snapshotRepository = module.get(SnapshotRepository);
    roomRepository = module.get(RoomRepository);
  });

  // -------------------------------------------------------------------------

  describe('persistStroke', () => {
    const dto = {
      strokeId: STROKE_ID,
      roomId: ROOM_ID,
      tool: 'PENCIL',
      color: '#111827',
      brushSize: 4,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
      ],
    } as DrawEndDto;

    it('allocates the sequence from the database, never from the client', () => {
      strokeRepository.create.mockResolvedValue(buildStroke({ sequence: 42 }));
      roomRepository.allocateStrokeSequence.mockResolvedValue(42);

      return service.persistStroke(ROOM_ID, USER_ID, dto).then(({ serialized }) => {
        expect(roomRepository.allocateStrokeSequence).toHaveBeenCalledWith(ROOM_ID, expect.anything());
        expect(serialized.sequence).toBe(42);
      });
    });

    it('attributes the stroke to the server-supplied user, not the payload', async () => {
      strokeRepository.create.mockResolvedValue(buildStroke());

      await service.persistStroke(ROOM_ID, USER_ID, dto);

      expect(strokeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID, roomId: ROOM_ID }),
        expect.anything(),
      );
    });

    it('clears the redo stack when new work is committed', async () => {
      strokeRepository.create.mockResolvedValue(buildStroke());

      await service.persistStroke(ROOM_ID, USER_ID, dto);

      expect(strokeRepository.purgeRedoStack).toHaveBeenCalledWith(ROOM_ID, USER_ID, expect.anything());
    });

    it('clamps the brush size to the configured maximum', async () => {
      strokeRepository.create.mockResolvedValue(buildStroke());

      await service.persistStroke(ROOM_ID, USER_ID, { ...dto, brushSize: 9_000 } as DrawEndDto);

      expect(strokeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ brushSize: 120 }),
        expect.anything(),
      );
    });

    it('normalises the colour so stored values are consistent', async () => {
      strokeRepository.create.mockResolvedValue(buildStroke());

      await service.persistStroke(ROOM_ID, USER_ID, { ...dto, color: '#abc' } as DrawEndDto);

      expect(strokeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ color: '#AABBCC' }),
        expect.anything(),
      );
    });

    it('stores a bounding box derived from the geometry', async () => {
      strokeRepository.create.mockResolvedValue(buildStroke());

      await service.persistStroke(ROOM_ID, USER_ID, dto);

      expect(strokeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ minX: 0, minY: 0, maxX: 10, maxY: 10 }),
        expect.anything(),
      );
    });

    it('refuses to write once the room hits its stroke ceiling', async () => {
      strokeRepository.countVisible.mockResolvedValue(20_000);

      await expect(service.persistStroke(ROOM_ID, USER_ID, dto)).rejects.toBeInstanceOf(
        StrokeLimitExceededException,
      );
      expect(strokeRepository.create).not.toHaveBeenCalled();
    });

    it('truncates a stroke that exceeds the point limit rather than rejecting it', async () => {
      strokeRepository.create.mockResolvedValue(buildStroke());

      // Zig-zag so simplification cannot collapse it below the limit.
      const points = Array.from({ length: 9_000 }, (_, i) => ({ x: i, y: (i % 2) * 100 }));
      await service.persistStroke(ROOM_ID, USER_ID, { ...dto, points } as DrawEndDto);

      const written = strokeRepository.create.mock.calls[0][0];
      expect(written.pointCount).toBeLessThanOrEqual(4000);
    });
  });

  // -------------------------------------------------------------------------

  describe('undo', () => {
    it('removes the caller’s most recent stroke and marks it UNDO', async () => {
      strokeRepository.findLatestVisibleByUser.mockResolvedValue(buildStroke());

      const result = await service.undo(ROOM_ID, USER_ID);

      expect(result.strokeId).toBe(STROKE_ID);
      expect(strokeRepository.softDelete).toHaveBeenCalledWith([STROKE_ID], 'UNDO', expect.anything());
    });

    it('only ever looks at strokes belonging to the caller', async () => {
      strokeRepository.findLatestVisibleByUser.mockResolvedValue(buildStroke());

      await service.undo(ROOM_ID, USER_ID);

      // The scoping that stops one collaborator reverting another's work.
      expect(strokeRepository.findLatestVisibleByUser).toHaveBeenCalledWith(
        ROOM_ID,
        USER_ID,
        expect.anything(),
      );
    });

    it('throws when the caller has nothing left to undo', async () => {
      strokeRepository.findLatestVisibleByUser.mockResolvedValue(null);

      await expect(service.undo(ROOM_ID, USER_ID)).rejects.toBeInstanceOf(NothingToUndoException);
      expect(strokeRepository.softDelete).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------

  describe('redo', () => {
    it('restores the caller’s most recently undone stroke', async () => {
      strokeRepository.findLatestUndoneByUser.mockResolvedValue(
        buildStroke({ deletedAt: new Date(), deletionReason: 'UNDO' }),
      );
      strokeRepository.restore.mockResolvedValue(buildStroke());

      const { stroke } = await service.redo(ROOM_ID, USER_ID);

      expect(stroke.id).toBe(STROKE_ID);
      expect(strokeRepository.restore).toHaveBeenCalledWith(STROKE_ID, expect.anything());
    });

    it('returns full geometry, because peers may have discarded the stroke', async () => {
      strokeRepository.findLatestUndoneByUser.mockResolvedValue(buildStroke());
      strokeRepository.restore.mockResolvedValue(buildStroke());

      const { stroke } = await service.redo(ROOM_ID, USER_ID);

      expect(stroke.points).toEqual([
        { x: 0, y: 0, p: 0.5 },
        { x: 10, y: 10, p: 0.5 },
      ]);
    });

    it('throws when the redo stack is empty', async () => {
      strokeRepository.findLatestUndoneByUser.mockResolvedValue(null);

      await expect(service.redo(ROOM_ID, USER_ID)).rejects.toBeInstanceOf(NothingToRedoException);
    });
  });

  // -------------------------------------------------------------------------

  describe('erase', () => {
    it('re-scopes the requested ids to the room before deleting', async () => {
      const { strokeIds } = await service.erase(ROOM_ID, OTHER_USER_ID, [STROKE_ID, 'foreign-id']);

      // The transaction stub only returns STROKE_ID as belonging to the room,
      // so the id from another board must not survive.
      expect(strokeIds).toEqual([STROKE_ID]);
      expect(strokeRepository.softDelete).toHaveBeenCalledWith([STROKE_ID], 'ERASE', expect.anything());
    });

    it('lets any participant erase, unlike undo', async () => {
      const { strokeIds } = await service.erase(ROOM_ID, OTHER_USER_ID, [STROKE_ID]);
      expect(strokeIds).toHaveLength(1);
    });
  });

  describe('clearBoard', () => {
    it('marks every visible stroke CLEAR so redo cannot resurrect them', async () => {
      strokeRepository.softDeleteAllVisible.mockResolvedValue([STROKE_ID, 'another']);

      const { clearedStrokeIds } = await service.clearBoard(ROOM_ID, USER_ID);

      expect(clearedStrokeIds).toHaveLength(2);
      expect(strokeRepository.softDeleteAllVisible).toHaveBeenCalledWith(
        ROOM_ID,
        'CLEAR',
        expect.anything(),
      );
    });
  });

  // -------------------------------------------------------------------------

  describe('getBoardState', () => {
    it('replays raw strokes when no snapshot exists', async () => {
      strokeRepository.findVisibleByRoom.mockResolvedValue([buildStroke({ sequence: 3 })]);

      const state = await service.getBoardState(ROOM_ID);

      expect(state.fromSnapshot).toBe(false);
      expect(state.snapshotId).toBeNull();
      expect(state.sequence).toBe(3);
      expect(state.strokes).toHaveLength(1);
    });

    it('seeds from a snapshot and appends only newer strokes', async () => {
      snapshotRepository.findLatest.mockResolvedValue({
        id: 'snap-1',
        sequence: 10,
        payload: [{ id: 'old-stroke', sequence: 4, points: [] }],
      } as never);
      strokeRepository.findVisibleByRoom.mockResolvedValue([buildStroke({ id: 'new', sequence: 11 })]);

      const state = await service.getBoardState(ROOM_ID);

      expect(state.fromSnapshot).toBe(true);
      expect(state.snapshotId).toBe('snap-1');
      expect(state.strokes.map((s) => s.id)).toEqual(['old-stroke', 'new']);
      expect(state.sequence).toBe(11);
      // Only strokes after the snapshot are read back from the strokes table.
      expect(strokeRepository.findVisibleByRoom).toHaveBeenCalledWith(ROOM_ID, 10);
    });

    it('drops snapshot strokes that were removed after the snapshot was taken', async () => {
      snapshotRepository.findLatest.mockResolvedValue({
        id: 'snap-1',
        sequence: 10,
        payload: [
          { id: 'kept', sequence: 4, points: [] },
          { id: 'undone-later', sequence: 5, points: [] },
        ],
      } as never);
      strokeRepository.findVisibleByRoom.mockResolvedValue([]);
      strokeRepository.findRemovedIds.mockResolvedValue(['undone-later']);

      const state = await service.getBoardState(ROOM_ID);

      // Without this filter a snapshot would resurrect work the user undid.
      expect(state.strokes.map((s) => s.id)).toEqual(['kept']);
    });
  });

  describe('getBoardDelta', () => {
    it('returns added and removed strokes since the cursor', async () => {
      strokeRepository.findVisibleByRoom.mockResolvedValue([buildStroke({ sequence: 7 })]);
      strokeRepository.findRemovedIds.mockResolvedValue(['gone']);

      const delta = await service.getBoardDelta(ROOM_ID, 5);

      expect(delta.sequence).toBe(7);
      expect(delta.strokes).toHaveLength(1);
      expect(delta.removedStrokeIds).toEqual(['gone']);
    });

    it('holds the cursor steady when nothing changed', async () => {
      strokeRepository.findVisibleByRoom.mockResolvedValue([]);

      const delta = await service.getBoardDelta(ROOM_ID, 12);

      expect(delta.sequence).toBe(12);
      expect(delta.strokes).toEqual([]);
    });
  });

  describe('getHistoryAvailability', () => {
    it('reports what the caller can undo and redo', async () => {
      strokeRepository.countUndoable.mockResolvedValue(2);
      strokeRepository.countRedoable.mockResolvedValue(0);

      expect(await service.getHistoryAvailability(ROOM_ID, USER_ID)).toEqual({
        canUndo: true,
        canRedo: false,
      });
    });
  });
});
