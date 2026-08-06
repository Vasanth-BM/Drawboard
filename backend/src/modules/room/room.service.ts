import { Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Prisma, type ParticipantRole, type Room } from '@prisma/client';
import type { Logger } from 'winston';

import { ROOM_CODE_MAX_ATTEMPTS } from '../../common/constants/app.constants';
import {
  InvalidRoomPasswordException,
  NotRoomParticipantException,
  RoomCodeGenerationException,
  RoomFullException,
  RoomNotFoundException,
} from '../../common/exceptions/domain.exceptions';
import { hashPassword, verifyPassword } from '../../common/utils/password.util';
import { generateRoomCode, normalizeRoomCode } from '../../common/utils/room-code.util';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma/prisma.service';
import { UsersService } from '../users/users.service';
import type { CreateRoomDto } from './dto/create-room.dto';
import type { JoinRoomDto } from './dto/join-room.dto';
import { ParticipantEntity, type ParticipantWithUser } from './entities/participant.entity';
import { RoomEntity, type RoomWithParticipants } from './entities/room.entity';
import { ParticipantRepository } from './participant.repository';
import { RoomRepository } from './room.repository';

/** Canonical UUID shape, used to tell an id from a join code. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface JoinResult {
  room: RoomWithParticipants;
  participant: ParticipantWithUser;
  participants: ParticipantWithUser[];
  /** True the first time this identity ever joined (vs. a reconnect). */
  isNewParticipant: boolean;
}

/**
 * Room lifecycle and membership.
 *
 * This service is the single authority on "may this user do this here?". Both
 * the REST controller and the WebSocket gateway delegate to it, so the rules
 * cannot drift between transports — which is precisely the bug you get when a
 * gateway grows its own copy of the join logic.
 */
@Injectable()
export class RoomService {
  constructor(
    private readonly roomRepository: RoomRepository,
    private readonly participantRepository: ParticipantRepository,
    private readonly usersService: UsersService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  // -------------------------------------------------------------------------
  // Creation
  // -------------------------------------------------------------------------

  async create(dto: CreateRoomDto): Promise<RoomWithParticipants> {
    const owner = dto.ownerId
      ? await this.usersService.resolveIdentity({
          userId: dto.ownerId,
          displayName: dto.ownerDisplayName,
        })
      : await this.usersService.create({ displayName: dto.ownerDisplayName });

    const passwordHash = dto.password ? await hashPassword(dto.password) : null;
    const room = await this.createWithUniqueCode({
      name: dto.name,
      visibility: dto.visibility ?? 'PUBLIC',
      passwordHash,
      maxParticipants: dto.maxParticipants ?? 50,
      owner: { connect: { id: owner.id } },
    });

    await this.participantRepository.upsertJoin({
      roomId: room.id,
      userId: owner.id,
      role: 'OWNER',
    });

    this.logger.info('room created', {
      context: 'RoomService',
      roomId: room.id,
      code: room.code,
      ownerId: owner.id,
      visibility: room.visibility,
    });

    return this.getRoomOrThrow(room.id, true);
  }

  /**
   * Allocates a room code, retrying on collision.
   *
   * Codes are generated optimistically and validated by the database's unique
   * index rather than by a pre-flight `SELECT`: a check-then-insert has a race
   * window where two requests both see the code as free. Catching P2002 is the
   * only collision check that is actually correct under concurrency.
   */
  private async createWithUniqueCode(
    data: Omit<Prisma.RoomCreateInput, 'code'>,
  ): Promise<Room> {
    for (let attempt = 0; attempt < ROOM_CODE_MAX_ATTEMPTS; attempt += 1) {
      // Widen the code as collisions accumulate — cheap insurance for a busy
      // instance where the 6-character space is unexpectedly crowded.
      const length = this.config.room.codeLength + (attempt >= 4 ? 2 : 0);
      const code = generateRoomCode(length);

      try {
        return await this.roomRepository.create({ ...data, code });
      } catch (error) {
        const isCollision =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

        if (!isCollision) throw error;

        this.logger.warn('room code collision', {
          context: 'RoomService',
          attempt: attempt + 1,
          code,
        });
      }
    }

    throw new RoomCodeGenerationException(ROOM_CODE_MAX_ATTEMPTS);
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  async getRoomOrThrow(identifier: string, withParticipants = false): Promise<RoomWithParticipants> {
    // Match a real UUID rather than merely testing for a hyphen: users type
    // codes with separators ("ab-12cd"), and treating those as ids skipped
    // normalisation and produced a spurious "room not found".
    const normalized = UUID_PATTERN.test(identifier) ? identifier : normalizeRoomCode(identifier);
    const room = await this.roomRepository.findByIdOrCode(normalized, withParticipants);
    if (!room) throw new RoomNotFoundException(identifier);
    return room;
  }

  async findOne(identifier: string): Promise<RoomEntity> {
    const room = await this.getRoomOrThrow(identifier, true);
    return RoomEntity.fromModel(room, true);
  }

  async listPublic(skip = 0, take = 20): Promise<RoomEntity[]> {
    const rooms = await this.roomRepository.findManyPublic({ skip, take });
    return rooms.map((room) => RoomEntity.fromModel(room));
  }

  async getActiveParticipants(roomId: string): Promise<ParticipantEntity[]> {
    const participants = await this.participantRepository.findActive(roomId);
    return participants.map((participant) => ParticipantEntity.fromModel(participant));
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  /**
   * Joins a room, resolving (or minting) the caller's identity on the way.
   *
   * Capacity is evaluated inside a transaction together with the membership
   * upsert so that two simultaneous joins cannot both slip past the limit.
   */
  async join(
    identifier: string,
    dto: JoinRoomDto,
    socketId?: string,
  ): Promise<JoinResult> {
    const room = await this.getRoomOrThrow(identifier);

    if (room.passwordHash) {
      const ok = dto.password ? await verifyPassword(dto.password, room.passwordHash) : false;
      if (!ok) throw new InvalidRoomPasswordException();
    }

    const user = await this.usersService.resolveIdentity({
      userId: dto.userId,
      displayName: dto.displayName,
      color: dto.color,
    });

    const { participant, isNewParticipant } = await this.prisma.transaction(async (tx) => {
      const existing = await this.participantRepository.findByRoomAndUser(room.id, user.id, tx);

      if (!existing) {
        const activeCount = await this.participantRepository.countActive(room.id, tx);
        if (activeCount >= room.maxParticipants) {
          throw new RoomFullException(room.code, room.maxParticipants);
        }
      }

      const role: ParticipantRole =
        existing?.role ?? (room.ownerId === user.id ? 'OWNER' : 'EDITOR');

      const upserted = await this.participantRepository.upsertJoin(
        { roomId: room.id, userId: user.id, role, socketId: socketId ?? null },
        tx,
      );

      await this.roomRepository.touchActivity(room.id, tx);

      return { participant: upserted, isNewParticipant: !existing };
    });

    const [refreshedRoom, participants] = await Promise.all([
      this.getRoomOrThrow(room.id, true),
      this.participantRepository.findActive(room.id),
    ]);

    this.logger.info('participant joined room', {
      context: 'RoomService',
      roomId: room.id,
      code: room.code,
      userId: user.id,
      socketId,
      isNewParticipant,
      activeParticipants: participants.length,
    });

    return { room: refreshedRoom, participant, participants, isNewParticipant };
  }

  async leave(identifier: string, userId: string): Promise<{ roomId: string; participantId: string }> {
    const room = await this.getRoomOrThrow(identifier);
    const participant = await this.participantRepository.findByRoomAndUser(room.id, userId);
    if (!participant) throw new NotRoomParticipantException(room.id);

    await this.participantRepository.markInactive(room.id, userId);
    await this.roomRepository.touchActivity(room.id);

    this.logger.info('participant left room', {
      context: 'RoomService',
      roomId: room.id,
      userId,
    });

    return { roomId: room.id, participantId: participant.id };
  }

  /** Bulk detach on socket disconnect — the client is already gone. */
  async releaseSocket(socketId: string): Promise<Array<{ roomId: string; userId: string; participantId: string }>> {
    const released = await this.participantRepository.deactivateBySocketId(socketId);
    return released.map((participant) => ({
      roomId: participant.roomId,
      userId: participant.userId,
      participantId: participant.id,
    }));
  }

  /**
   * Moves a membership to another of the same user's live sockets.
   *
   * Called when one of several sockets belonging to one identity disconnects —
   * the user is still present, so the row must follow a socket that is.
   */
  async reassignSocket(roomId: string, userId: string, socketId: string): Promise<void> {
    await this.participantRepository.reassignSocket(roomId, userId, socketId);

    this.logger.debug('participant socket reassigned', {
      context: 'RoomService',
      roomId,
      userId,
      socketId,
    });
  }

  async assertParticipant(roomId: string, userId: string): Promise<ParticipantWithUser> {
    const participant = await this.participantRepository.findByRoomAndUser(roomId, userId);
    if (!participant) throw new NotRoomParticipantException(roomId);
    return participant;
  }

  // -------------------------------------------------------------------------
  // Deletion
  // -------------------------------------------------------------------------

  /**
   * Permanently removes a room and everything attached to it.
   *
   * Runs in a transaction so a board can never be left half-deleted (strokes
   * gone, room still joinable). Ownership is enforced only while the room still
   * has an owner — an owner may have been reaped, and an orphaned room must
   * stay deletable.
   */
  async remove(identifier: string, requestedByUserId?: string): Promise<{ id: string; code: string }> {
    const room = await this.getRoomOrThrow(identifier);

    if (room.ownerId && requestedByUserId && room.ownerId !== requestedByUserId) {
      throw new NotRoomParticipantException(room.id);
    }

    await this.prisma.transaction(async (tx) => {
      await tx.stroke.deleteMany({ where: { roomId: room.id } });
      await tx.roomSnapshot.deleteMany({ where: { roomId: room.id } });
      await tx.roomParticipant.deleteMany({ where: { roomId: room.id } });
      await tx.room.delete({ where: { id: room.id } });
    });

    this.logger.info('room deleted', {
      context: 'RoomService',
      roomId: room.id,
      code: room.code,
      requestedByUserId,
    });

    return { id: room.id, code: room.code };
  }

  // -------------------------------------------------------------------------
  // Activity
  // -------------------------------------------------------------------------

  touchActivity(roomId: string): Promise<void> {
    return this.roomRepository.touchActivity(roomId);
  }

  updateCursor(roomId: string, userId: string, x: number, y: number): Promise<void> {
    return this.participantRepository.updateCursor(roomId, userId, x, y);
  }
}
