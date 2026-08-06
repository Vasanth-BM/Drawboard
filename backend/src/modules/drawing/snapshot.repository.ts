import { Injectable } from '@nestjs/common';
import { Prisma, type RoomSnapshot } from '@prisma/client';

import { PrismaService } from '../../database/prisma/prisma.service';

@Injectable()
export class SnapshotRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(
    data: Prisma.RoomSnapshotUncheckedCreateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<RoomSnapshot> {
    return (tx ?? this.prisma).roomSnapshot.create({ data });
  }

  /** Newest usable snapshot for a room, or null when none exists yet. */
  findLatest(roomId: string, tx?: Prisma.TransactionClient): Promise<RoomSnapshot | null> {
    return (tx ?? this.prisma).roomSnapshot.findFirst({
      where: { roomId, deletedAt: null },
      orderBy: { sequence: 'desc' },
    });
  }

  findByRoom(roomId: string, take = 10): Promise<RoomSnapshot[]> {
    return this.prisma.roomSnapshot.findMany({
      where: { roomId, deletedAt: null },
      orderBy: { sequence: 'desc' },
      take,
    });
  }

  /**
   * Keeps the `keep` newest snapshots and drops the rest.
   *
   * Retaining a couple of generations is deliberate: a snapshot is a compacted
   * copy of the board, so an older one is a usable recovery point if the newest
   * turns out to be corrupt.
   */
  async prune(roomId: string, keep: number): Promise<number> {
    const survivors = await this.prisma.roomSnapshot.findMany({
      where: { roomId, deletedAt: null },
      orderBy: { sequence: 'desc' },
      take: keep,
      select: { id: true },
    });

    const result = await this.prisma.roomSnapshot.deleteMany({
      where: { roomId, id: { notIn: survivors.map((row) => row.id) } },
    });

    return result.count;
  }

  async deleteByRoom(roomId: string, tx?: Prisma.TransactionClient): Promise<number> {
    const result = await (tx ?? this.prisma).roomSnapshot.deleteMany({ where: { roomId } });
    return result.count;
  }
}
