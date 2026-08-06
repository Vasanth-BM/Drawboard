import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';

import { PrismaService } from '../../database/prisma/prisma.service';

/**
 * Data access for `User`.
 *
 * Isolating Prisma behind a repository keeps `UsersService` free of query
 * syntax, gives every soft-delete filter exactly one home (a forgotten
 * `deletedAt: null` is otherwise a classic source of "deleted users reappear"
 * bugs), and makes the service trivially unit-testable with a stub.
 */
@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get notDeleted(): Prisma.UserWhereInput {
    return { deletedAt: null };
  }

  create(data: Prisma.UserCreateInput, tx?: Prisma.TransactionClient): Promise<User> {
    return (tx ?? this.prisma).user.create({ data });
  }

  findById(id: string, tx?: Prisma.TransactionClient): Promise<User | null> {
    return (tx ?? this.prisma).user.findFirst({ where: { id, ...this.notDeleted } });
  }

  findManyByIds(ids: string[]): Promise<User[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.prisma.user.findMany({ where: { id: { in: ids }, ...this.notDeleted } });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { email, ...this.notDeleted } });
  }

  update(id: string, data: Prisma.UserUpdateInput, tx?: Prisma.TransactionClient): Promise<User> {
    return (tx ?? this.prisma).user.update({ where: { id }, data });
  }

  /** Bumps presence without a read-modify-write round trip. */
  async touch(id: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, ...this.notDeleted },
      data: { lastSeenAt: new Date() },
    });
  }

  async softDelete(id: string, tx?: Prisma.TransactionClient): Promise<void> {
    await (tx ?? this.prisma).user.updateMany({
      where: { id, ...this.notDeleted },
      data: { deletedAt: new Date() },
    });
  }

  /**
   * Anonymous accounts that have not been seen since `cutoff` and hold no
   * remaining room membership — safe to reap.
   */
  findStaleAnonymous(cutoff: Date, limit = 500): Promise<User[]> {
    return this.prisma.user.findMany({
      where: {
        isAnonymous: true,
        deletedAt: null,
        lastSeenAt: { lt: cutoff },
        participants: { none: {} },
      },
      take: limit,
      orderBy: { lastSeenAt: 'asc' },
    });
  }

  async hardDeleteMany(ids: string[], tx?: Prisma.TransactionClient): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await (tx ?? this.prisma).user.deleteMany({ where: { id: { in: ids } } });
    return result.count;
  }
}
