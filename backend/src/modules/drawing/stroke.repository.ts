import { Injectable } from '@nestjs/common';
import { Prisma, type Stroke, type StrokeDeletionReason } from '@prisma/client';

import { PrismaService } from '../../database/prisma/prisma.service';

/**
 * Data access for `Stroke`.
 *
 * Every read is explicit about visibility (`deletedAt: null`) because an undone
 * stroke still physically exists — that is what makes redo possible — and a
 * query that forgets the filter would silently resurrect it on the canvas.
 */
@Injectable()
export class StrokeRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get visible(): Prisma.StrokeWhereInput {
    return { deletedAt: null };
  }

  create(data: Prisma.StrokeUncheckedCreateInput, tx?: Prisma.TransactionClient): Promise<Stroke> {
    return (tx ?? this.prisma).stroke.create({ data });
  }

  findById(id: string, tx?: Prisma.TransactionClient): Promise<Stroke | null> {
    return (tx ?? this.prisma).stroke.findUnique({ where: { id } });
  }

  /** Ordered replay of everything currently on the board. */
  findVisibleByRoom(roomId: string, sinceSequence = 0, take?: number): Promise<Stroke[]> {
    return this.prisma.stroke.findMany({
      where: { roomId, ...this.visible, sequence: { gt: sinceSequence } },
      orderBy: { sequence: 'asc' },
      ...(take ? { take } : {}),
    });
  }

  /**
   * Ids of strokes the client may still be rendering but the server has since
   * removed. Bounded to `sequence <= sinceSequence` — anything newer than the
   * client's cursor was never sent to it in the first place.
   */
  async findRemovedIds(roomId: string, sinceSequence: number): Promise<string[]> {
    if (sinceSequence <= 0) return [];

    const rows = await this.prisma.stroke.findMany({
      where: { roomId, deletedAt: { not: null }, sequence: { lte: sinceSequence } },
      select: { id: true },
      orderBy: { sequence: 'asc' },
    });

    return rows.map((row) => row.id);
  }

  /** The stroke a user's next undo would remove. */
  findLatestVisibleByUser(
    roomId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Stroke | null> {
    return (tx ?? this.prisma).stroke.findFirst({
      where: { roomId, userId, deletedAt: null },
      orderBy: { sequence: 'desc' },
    });
  }

  /**
   * The stroke a user's next redo would restore.
   *
   * Restricted to `deletionReason: UNDO`: a stroke removed by someone else's
   * eraser, or by a board clear, must not come back through this user's redo.
   */
  findLatestUndoneByUser(
    roomId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Stroke | null> {
    return (tx ?? this.prisma).stroke.findFirst({
      where: { roomId, userId, deletedAt: { not: null }, deletionReason: 'UNDO' },
      orderBy: { sequence: 'desc' },
    });
  }

  async softDelete(
    ids: string[],
    reason: StrokeDeletionReason,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    if (ids.length === 0) return 0;

    const result = await (tx ?? this.prisma).stroke.updateMany({
      where: { id: { in: ids }, deletedAt: null },
      data: { deletedAt: new Date(), deletionReason: reason },
    });
    return result.count;
  }

  /** Clears the board. Returns the ids removed so they can be broadcast. */
  async softDeleteAllVisible(
    roomId: string,
    reason: StrokeDeletionReason,
    tx?: Prisma.TransactionClient,
  ): Promise<string[]> {
    const client = tx ?? this.prisma;
    const rows = await client.stroke.findMany({
      where: { roomId, deletedAt: null },
      select: { id: true },
    });

    if (rows.length === 0) return [];

    await client.stroke.updateMany({
      where: { roomId, deletedAt: null },
      data: { deletedAt: new Date(), deletionReason: reason },
    });

    return rows.map((row) => row.id);
  }

  async restore(id: string, tx?: Prisma.TransactionClient): Promise<Stroke> {
    return (tx ?? this.prisma).stroke.update({
      where: { id },
      data: { deletedAt: null, deletionReason: null },
    });
  }

  /**
   * Drops a user's redo history for a room.
   *
   * Standard editor semantics: drawing something new after an undo makes the
   * undone work unreachable. Hard-deleting those rows keeps the invariant
   * enforceable in SQL and doubles as garbage collection.
   */
  async purgeRedoStack(
    roomId: string,
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const result = await (tx ?? this.prisma).stroke.deleteMany({
      where: { roomId, userId, deletionReason: 'UNDO', deletedAt: { not: null } },
    });
    return result.count;
  }

  countVisible(roomId: string, tx?: Prisma.TransactionClient): Promise<number> {
    return (tx ?? this.prisma).stroke.count({ where: { roomId, ...this.visible } });
  }

  countUndoable(roomId: string, userId: string): Promise<number> {
    return this.prisma.stroke.count({ where: { roomId, userId, deletedAt: null } });
  }

  countRedoable(roomId: string, userId: string): Promise<number> {
    return this.prisma.stroke.count({
      where: { roomId, userId, deletedAt: { not: null }, deletionReason: 'UNDO' },
    });
  }

  /** Bulk insert of the normalized point projection (analytics opt-in). */
  async createNormalizedPoints(
    rows: Prisma.StrokePointUncheckedCreateInput[],
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const result = await (tx ?? this.prisma).strokePoint.createMany({
      data: rows,
      skipDuplicates: true,
    });
    return result.count;
  }

  /** Permanently drops strokes already covered by a snapshot and long deleted. */
  async hardDeleteRemovedBefore(roomId: string, before: Date): Promise<number> {
    const result = await this.prisma.stroke.deleteMany({
      where: { roomId, deletedAt: { not: null, lt: before } },
    });
    return result.count;
  }
}
