import { Test, type TestingModule } from '@nestjs/testing';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Prisma, type Room, type User } from '@prisma/client';

import {
  InvalidRoomPasswordException,
  NotRoomParticipantException,
  RoomCodeGenerationException,
  RoomFullException,
  RoomNotFoundException,
} from '@app/common/exceptions/domain.exceptions';
import { hashPassword } from '@app/common/utils/password.util';
import { AppConfigService } from '@app/config/app-config.service';
import { PrismaService } from '@app/database/prisma/prisma.service';
import { UsersService } from '@app/modules/users/users.service';
import { ParticipantRepository } from '@app/modules/room/participant.repository';
import { RoomRepository } from '@app/modules/room/room.repository';
import { RoomService } from '@app/modules/room/room.service';

const ROOM_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

const buildRoom = (overrides: Partial<Room> = {}): Room =>
  ({
    id: ROOM_ID,
    code: 'AB12CD',
    name: 'Test board',
    visibility: 'PUBLIC',
    passwordHash: null,
    maxParticipants: 50,
    ownerId: USER_ID,
    strokeSequence: 0,
    lastActivityAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  }) as Room;

const buildUser = (overrides: Partial<User> = {}): User =>
  ({
    id: USER_ID,
    displayName: 'Ada',
    email: null,
    color: '#4F46E5',
    isAnonymous: true,
    lastSeenAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  }) as User;

describe('RoomService', () => {
  let service: RoomService;
  let roomRepository: jest.Mocked<RoomRepository>;
  let participantRepository: jest.Mocked<ParticipantRepository>;
  let usersService: jest.Mocked<UsersService>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RoomService,
        {
          provide: RoomRepository,
          useValue: {
            create: jest.fn(),
            findByIdOrCode: jest.fn(),
            findManyPublic: jest.fn().mockResolvedValue([]),
            touchActivity: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ParticipantRepository,
          useValue: {
            upsertJoin: jest.fn(),
            findByRoomAndUser: jest.fn().mockResolvedValue(null),
            findActive: jest.fn().mockResolvedValue([]),
            countActive: jest.fn().mockResolvedValue(0),
            markInactive: jest.fn().mockResolvedValue(1),
            deactivateBySocketId: jest.fn().mockResolvedValue([]),
            reassignSocket: jest.fn().mockResolvedValue(undefined),
            updateCursor: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: UsersService,
          useValue: {
            create: jest.fn().mockResolvedValue(buildUser()),
            resolveIdentity: jest.fn().mockResolvedValue(buildUser()),
          },
        },
        {
          provide: PrismaService,
          // The transaction body is executed against a stub client so the
          // cascade logic inside `remove` is genuinely exercised rather than
          // mocked out at the boundary.
          useValue: {
            transaction: jest.fn(async (handler: (tx: unknown) => Promise<unknown>) =>
              handler({
                stroke: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
                roomSnapshot: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
                roomParticipant: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
                room: { delete: jest.fn().mockResolvedValue({}) },
              }),
            ),
          },
        },
        {
          provide: AppConfigService,
          useValue: { room: { codeLength: 6 } },
        },
        {
          provide: WINSTON_MODULE_PROVIDER,
          useValue: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(RoomService);
    roomRepository = module.get(RoomRepository);
    participantRepository = module.get(ParticipantRepository);
    usersService = module.get(UsersService);
  });

  // -------------------------------------------------------------------------

  describe('create', () => {
    beforeEach(() => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom());
      participantRepository.upsertJoin.mockResolvedValue({ id: 'p1', user: buildUser() } as never);
    });

    it('generates a code in the documented format', async () => {
      roomRepository.create.mockResolvedValue(buildRoom());

      await service.create({ name: 'Test board' });

      const created = roomRepository.create.mock.calls[0][0];
      expect(created.code).toMatch(/^[A-Z0-9]{6,8}$/);
    });

    it('makes the creator the room OWNER', async () => {
      roomRepository.create.mockResolvedValue(buildRoom());

      await service.create({ name: 'Test board' });

      expect(participantRepository.upsertJoin).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'OWNER' }),
      );
    });

    it('retries with a fresh code when the unique index rejects one', async () => {
      const collision = new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '6.0.0',
      });

      roomRepository.create
        .mockRejectedValueOnce(collision)
        .mockRejectedValueOnce(collision)
        .mockResolvedValue(buildRoom());

      await service.create({ name: 'Test board' });

      expect(roomRepository.create).toHaveBeenCalledTimes(3);
      // Each attempt must use a *different* code, or the retry is pointless.
      const codes = roomRepository.create.mock.calls.map((call) => call[0].code);
      expect(new Set(codes).size).toBe(3);
    });

    it('widens the code after repeated collisions', async () => {
      const collision = new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '6.0.0',
      });

      roomRepository.create.mockRejectedValue(collision);
      await expect(service.create({ name: 'Test board' })).rejects.toBeInstanceOf(
        RoomCodeGenerationException,
      );

      const lastCode = roomRepository.create.mock.calls.at(-1)?.[0].code as string;
      expect(lastCode).toHaveLength(8);
    });

    it('propagates errors that are not code collisions', async () => {
      roomRepository.create.mockRejectedValue(new Error('connection lost'));

      await expect(service.create({ name: 'Test board' })).rejects.toThrow('connection lost');
      expect(roomRepository.create).toHaveBeenCalledTimes(1);
    });

    it('hashes a room password instead of storing it', async () => {
      roomRepository.create.mockResolvedValue(buildRoom());

      await service.create({ name: 'Test board', password: 'hunter2' });

      const created = roomRepository.create.mock.calls[0][0];
      expect(created.passwordHash).toMatch(/^scrypt\$/);
      expect(created.passwordHash).not.toContain('hunter2');
    });
  });

  // -------------------------------------------------------------------------

  describe('getRoomOrThrow', () => {
    it('resolves a lowercase, punctuated code', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom());

      await service.getRoomOrThrow('ab-12cd');

      expect(roomRepository.findByIdOrCode).toHaveBeenCalledWith('AB12CD', false);
    });

    it('passes a UUID through untouched', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom());

      await service.getRoomOrThrow(ROOM_ID);

      expect(roomRepository.findByIdOrCode).toHaveBeenCalledWith(ROOM_ID, false);
    });

    it('throws when the room is gone', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(null);

      await expect(service.getRoomOrThrow('ZZZZZZ')).rejects.toBeInstanceOf(RoomNotFoundException);
    });
  });

  // -------------------------------------------------------------------------

  describe('join', () => {
    beforeEach(() => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom());
      participantRepository.upsertJoin.mockResolvedValue({
        id: 'p1',
        role: 'EDITOR',
        user: buildUser(),
      } as never);
    });

    it('resolves the identity and records membership', async () => {
      const result = await service.join('AB12CD', { displayName: 'Ada' }, 'socket-1');

      expect(usersService.resolveIdentity).toHaveBeenCalled();
      expect(result.isNewParticipant).toBe(true);
      expect(participantRepository.upsertJoin).toHaveBeenCalledWith(
        expect.objectContaining({ socketId: 'socket-1' }),
        expect.anything(),
      );
    });

    it('treats a returning participant as a reconnect, not a new join', async () => {
      participantRepository.findByRoomAndUser.mockResolvedValue({
        id: 'p1',
        role: 'EDITOR',
        user: buildUser(),
      } as never);

      const result = await service.join('AB12CD', {}, 'socket-2');

      expect(result.isNewParticipant).toBe(false);
      // Capacity must not be re-checked for someone already in the room, or a
      // full board would refuse to let its own members reconnect.
      expect(participantRepository.countActive).not.toHaveBeenCalled();
    });

    it('preserves an existing role across a reconnect', async () => {
      participantRepository.findByRoomAndUser.mockResolvedValue({
        id: 'p1',
        role: 'OWNER',
        user: buildUser(),
      } as never);

      await service.join('AB12CD', {}, 'socket-2');

      expect(participantRepository.upsertJoin).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'OWNER' }),
        expect.anything(),
      );
    });

    it('refuses a new participant once the room is full', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom({ maxParticipants: 2 }));
      participantRepository.countActive.mockResolvedValue(2);

      await expect(service.join('AB12CD', {}, 'socket-3')).rejects.toBeInstanceOf(RoomFullException);
    });

    it('accepts a correct room password', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(
        buildRoom({ passwordHash: await hashPassword('hunter2') }),
      );

      await expect(service.join('AB12CD', { password: 'hunter2' }, 's')).resolves.toBeDefined();
    });

    it('rejects a wrong password', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(
        buildRoom({ passwordHash: await hashPassword('hunter2') }),
      );

      await expect(service.join('AB12CD', { password: 'nope' }, 's')).rejects.toBeInstanceOf(
        InvalidRoomPasswordException,
      );
    });

    it('rejects a missing password on a protected room', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(
        buildRoom({ passwordHash: await hashPassword('hunter2') }),
      );

      await expect(service.join('AB12CD', {}, 's')).rejects.toBeInstanceOf(
        InvalidRoomPasswordException,
      );
    });

    it('marks the room active so the reaper leaves it alone', async () => {
      await service.join('AB12CD', {}, 'socket-1');
      expect(roomRepository.touchActivity).toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------

  describe('leave', () => {
    it('deactivates a known participant', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom());
      participantRepository.findByRoomAndUser.mockResolvedValue({ id: 'p1' } as never);

      const result = await service.leave('AB12CD', USER_ID);

      expect(result).toEqual({ roomId: ROOM_ID, participantId: 'p1' });
      expect(participantRepository.markInactive).toHaveBeenCalledWith(ROOM_ID, USER_ID);
    });

    it('throws for someone who never joined', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom());
      participantRepository.findByRoomAndUser.mockResolvedValue(null);

      await expect(service.leave('AB12CD', USER_ID)).rejects.toBeInstanceOf(
        NotRoomParticipantException,
      );
    });
  });

  describe('remove', () => {
    it('lets the owner delete their room', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom({ ownerId: USER_ID }));

      await expect(service.remove('AB12CD', USER_ID)).resolves.toEqual({
        id: ROOM_ID,
        code: 'AB12CD',
      });
    });

    it('refuses deletion by a non-owner', async () => {
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom({ ownerId: 'someone-else' }));

      await expect(service.remove('AB12CD', USER_ID)).rejects.toBeInstanceOf(
        NotRoomParticipantException,
      );
    });

    it('allows deletion of an orphaned room', async () => {
      // The owner may have been reaped; an ownerless room must stay deletable
      // rather than becoming permanently stuck.
      roomRepository.findByIdOrCode.mockResolvedValue(buildRoom({ ownerId: null }));

      await expect(service.remove('AB12CD', USER_ID)).resolves.toBeDefined();
    });
  });
});
