import { Injectable } from '@nestjs/common';
import { Prisma, type Room } from '@prisma/client';

import { PrismaService } from '../../database/prisma/prisma.service';
import type { RoomWithParticipants } from './entities/room.entity';

/**
 * Participants + their user profiles — the shape every presence view needs.
 *
 * Intentionally unfiltered: `RoomEntity` reports both total membership and
 * live presence, so filtering to `isActive` here would make the two counts
 * identical and hide everyone who has ever joined.
 */
const participantsInclude = {
  participants: {
    include: { user: true },
    orderBy: { joinedAt: 'asc' },
  },
} satisfies Prisma.RoomInclude;

@Injectable()
export class RoomRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get alive(): Prisma.RoomWhereInput {
    return { deletedAt: null };
  }

  create(data: Prisma.RoomCreateInput, tx?: Prisma.TransactionClient): Promise<Room> {
    return (tx ?? this.prisma).room.create({ data });
  }

  findById(id: string, tx?: Prisma.TransactionClient): Promise<Room | null> {
    return (tx ?? this.prisma).room.findFirst({ where: { id, ...this.alive } });
  }

  findByCode(code: string, tx?: Prisma.TransactionClient): Promise<Room | null> {
    return (tx ?? this.prisma).room.findFirst({ where: { code, ...this.alive } });
  }

  /**
   * Resolves the `:id` path parameter, which accepts *either* a UUID or a room
   * code. Users share codes, links carry ids — supporting both means one
   * endpoint instead of two near-identical ones.
   */
  findByIdOrCode(identifier: string, withParticipants = false): Promise<RoomWithParticipants | null> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);

    return this.prisma.room.findFirst({
      where: {
        ...this.alive,
        ...(isUuid ? { id: identifier } : { code: identifier.toUpperCase() }),
      },
      ...(withParticipants ? { include: participantsInclude } : {}),
    });
  }

  findManyPublic(params: { skip?: number; take?: number } = {}): Promise<RoomWithParticipants[]> {
    return this.prisma.room.findMany({
      where: { ...this.alive, visibility: 'PUBLIC' },
      include: participantsInclude,
      orderBy: { lastActivityAt: 'desc' },
      skip: params.skip ?? 0,
      take: Math.min(params.take ?? 20, 100),
    });
  }

  update(id: string, data: Prisma.RoomUpdateInput, tx?: Prisma.TransactionClient): Promise<Room> {
    return (tx ?? this.prisma).room.update({ where: { id }, data });
  }

  /**
   * Marks the room as active *now*.
   *
   * `updateMany` (not `update`) so a race with the cleanup job — the room being
   * deleted between the read and the write — is a no-op instead of a P2025.
   */
  async touchActivity(id: string, tx?: Prisma.TransactionClient): Promise<void> {
    await (tx ?? this.prisma).room.updateMany({
      where: { id, deletedAt: null },
      data: { lastActivityAt: new Date() },
    });
  }

  /**
   * Atomically allocates the next stroke sequence for a room.
   *
   * The increment happens inside the database, so concurrent writers can never
   * be handed the same number — which is exactly what a read-then-write in
   * application code would do under load.
   */
  async allocateStrokeSequence(id: string, tx?: Prisma.TransactionClient): Promise<number> {
    const room = await (tx ?? this.prisma).room.update({
      where: { id },
      data: { strokeSequence: { increment: 1 }, lastActivityAt: new Date() },
      select: { strokeSequence: true },
    });
    return room.strokeSequence;
  }

  async softDelete(id: string, tx?: Prisma.TransactionClient): Promise<void> {
    await (tx ?? this.prisma).room.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }

  async hardDelete(id: string, tx?: Prisma.TransactionClient): Promise<void> {
    // Strokes, participants and snapshots are removed by ON DELETE CASCADE.
    await (tx ?? this.prisma).room.delete({ where: { id } });
  }

  /** Rooms with no activity since `cutoff` — candidates for the reaper. */
  findExpired(cutoff: Date, limit = 100): Promise<Room[]> {
    return this.prisma.room.findMany({
      where: { deletedAt: null, lastActivityAt: { lt: cutoff } },
      orderBy: { lastActivityAt: 'asc' },
      take: limit,
    });
  }

  /** Rooms touched since `since` — candidates for snapshotting. */
  findActiveSince(since: Date, limit = 200): Promise<Room[]> {
    return this.prisma.room.findMany({
      where: { deletedAt: null, lastActivityAt: { gte: since } },
      orderBy: { lastActivityAt: 'desc' },
      take: limit,
    });
  }

  countAlive(): Promise<number> {
    return this.prisma.room.count({ where: this.alive });
  }
}
