import { Injectable } from '@nestjs/common';
import { Prisma, type ParticipantRole, type RoomParticipant } from '@prisma/client';

import { PrismaService } from '../../database/prisma/prisma.service';
import type { ParticipantWithUser } from './entities/participant.entity';

@Injectable()
export class ParticipantRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Idempotent join.
   *
   * A reconnect (tab refresh, flaky wifi, mobile backgrounding) must reuse the
   * existing membership row rather than create a duplicate — the
   * `@@unique([roomId, userId])` constraint plus this upsert is what makes
   * "rejoin" free of side effects.
   *
   * `isActive` means "holds a live socket", not "is a member". Only a socket
   * join may set it: the REST endpoint registers membership and leaves presence
   * untouched, otherwise a client that called `POST /rooms/:id/join` and never
   * opened a socket would sit in the participant list forever with nothing to
   * ever remove it.
   */
  upsertJoin(
    params: { roomId: string; userId: string; role?: ParticipantRole; socketId?: string | null },
    tx?: Prisma.TransactionClient,
  ): Promise<ParticipantWithUser> {
    const { roomId, userId, role = 'EDITOR', socketId = null } = params;
    const activating = socketId !== null;

    return (tx ?? this.prisma).roomParticipant.upsert({
      where: { roomId_userId: { roomId, userId } },
      create: { roomId, userId, role, socketId, isActive: activating },
      update: activating ? { isActive: true, socketId, leftAt: null } : {},
      include: { user: true },
    });
  }

  findByRoomAndUser(
    roomId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ParticipantWithUser | null> {
    return (tx ?? this.prisma).roomParticipant.findUnique({
      where: { roomId_userId: { roomId, userId } },
      include: { user: true },
    });
  }

  findBySocketId(socketId: string): Promise<ParticipantWithUser | null> {
    return this.prisma.roomParticipant.findFirst({
      where: { socketId },
      include: { user: true },
    });
  }

  findActive(roomId: string, tx?: Prisma.TransactionClient): Promise<ParticipantWithUser[]> {
    return (tx ?? this.prisma).roomParticipant.findMany({
      where: { roomId, isActive: true },
      include: { user: true },
      orderBy: { joinedAt: 'asc' },
    });
  }

  countActive(roomId: string, tx?: Prisma.TransactionClient): Promise<number> {
    return (tx ?? this.prisma).roomParticipant.count({ where: { roomId, isActive: true } });
  }

  async markInactive(
    roomId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await (tx ?? this.prisma).roomParticipant.updateMany({
      where: { roomId, userId, isActive: true },
      data: { isActive: false, socketId: null, leftAt: new Date() },
    });
    return result.count;
  }

  /**
   * Detaches every membership bound to a socket id.
   *
   * Called on `disconnect`, where the socket is all we have: the client is gone
   * and cannot tell us which room it was in.
   */
  async deactivateBySocketId(socketId: string): Promise<RoomParticipant[]> {
    const participants = await this.prisma.roomParticipant.findMany({ where: { socketId } });
    if (participants.length === 0) return [];

    await this.prisma.roomParticipant.updateMany({
      where: { socketId },
      data: { isActive: false, socketId: null, leftAt: new Date() },
    });

    return participants;
  }

  /**
   * Recovers presence after an ungraceful shutdown.
   *
   * If the process dies, participant rows are left `isActive: true` with a
   * socket id that no longer exists anywhere. Clearing them at boot prevents
   * ghost users lingering in every room's presence list.
   */
  async deactivateAll(): Promise<number> {
    const result = await this.prisma.roomParticipant.updateMany({
      where: { isActive: true },
      data: { isActive: false, socketId: null, leftAt: new Date() },
    });
    return result.count;
  }

  /**
   * Hands a membership row over to a different live socket.
   *
   * One identity can hold several sockets at once — a second browser tab is the
   * everyday case. The row tracks a single `socketId`, so when the socket that
   * currently owns it goes away while others remain, ownership must move to a
   * survivor. Without this the user would be marked offline while still
   * connected, and would vanish from everyone's presence list.
   */
  async reassignSocket(
    roomId: string,
    userId: string,
    socketId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    await (tx ?? this.prisma).roomParticipant.updateMany({
      where: { roomId, userId },
      data: { socketId, isActive: true, leftAt: null },
    });
  }

  async updateCursor(
    roomId: string,
    userId: string,
    cursorX: number,
    cursorY: number,
  ): Promise<void> {
    await this.prisma.roomParticipant.updateMany({
      where: { roomId, userId },
      data: { cursorX, cursorY },
    });
  }

  async setRole(
    roomId: string,
    userId: string,
    role: ParticipantRole,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    await (tx ?? this.prisma).roomParticipant.updateMany({
      where: { roomId, userId },
      data: { role },
    });
  }

  async deleteByRoom(roomId: string, tx?: Prisma.TransactionClient): Promise<number> {
    const result = await (tx ?? this.prisma).roomParticipant.deleteMany({ where: { roomId } });
    return result.count;
  }
}
