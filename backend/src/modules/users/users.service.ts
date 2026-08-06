import { Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { User } from '@prisma/client';
import type { Logger } from 'winston';

import { UserNotFoundException } from '../../common/exceptions/domain.exceptions';
import { colorForId, normalizeHexColor, randomPresenceColor } from '../../common/utils/color.util';
import { generateDisplayName, sanitizeDisplayName } from '../../common/utils/display-name.util';
import type { CreateUserDto } from './dto/create-user.dto';
import type { UpdateUserDto } from './dto/update-user.dto';
import { UsersRepository } from './users.repository';

/**
 * User lifecycle.
 *
 * The product is "open a link and draw", so identity is deliberately cheap: an
 * anonymous `User` row is created on first contact and its id is persisted in
 * the browser. That row is what makes per-user undo, stroke attribution and
 * presence colours work across reconnects and server restarts — none of which
 * would be possible if identity lived only in socket memory.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly repository: UsersRepository,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  async create(dto: CreateUserDto): Promise<User> {
    const user = await this.repository.create({
      displayName: sanitizeDisplayName(dto.displayName) ?? generateDisplayName(),
      color: (dto.color && normalizeHexColor(dto.color)) ?? randomPresenceColor(),
      email: dto.email ?? null,
      isAnonymous: dto.isAnonymous ?? true,
    });

    this.logger.info('user created', {
      context: 'UsersService',
      userId: user.id,
      isAnonymous: user.isAnonymous,
    });

    return user;
  }

  async findById(id: string): Promise<User> {
    const user = await this.repository.findById(id);
    if (!user) throw new UserNotFoundException(id);
    return user;
  }

  findByIdOrNull(id: string): Promise<User | null> {
    return this.repository.findById(id);
  }

  findManyByIds(ids: string[]): Promise<User[]> {
    return this.repository.findManyByIds([...new Set(ids)]);
  }

  /**
   * Resolves the identity behind a request, creating one when needed.
   *
   * Called on every `join-room`. A client that presents a known id keeps its
   * history; a client presenting an unknown or expired id transparently gets a
   * new identity instead of an error, because a stale localStorage entry must
   * never be a dead end for the user.
   */
  async resolveIdentity(input: {
    userId?: string | null;
    displayName?: string | null;
    color?: string | null;
  }): Promise<User> {
    const displayName = sanitizeDisplayName(input.displayName);
    const color = input.color ? normalizeHexColor(input.color) : null;

    if (input.userId) {
      const existing = await this.repository.findById(input.userId);
      if (existing) {
        const needsUpdate =
          (displayName !== null && displayName !== existing.displayName) ||
          (color !== null && color !== existing.color);

        if (!needsUpdate) {
          await this.repository.touch(existing.id);
          return existing;
        }

        return this.repository.update(existing.id, {
          ...(displayName ? { displayName } : {}),
          ...(color ? { color } : {}),
          lastSeenAt: new Date(),
        });
      }
    }

    const created = await this.repository.create({
      displayName: displayName ?? generateDisplayName(),
      color: color ?? randomPresenceColor(),
      isAnonymous: true,
    });

    // Deterministic fallback colour keeps cursors stable if the client later
    // loses its stored profile but keeps its id.
    if (!color) {
      return this.repository.update(created.id, { color: colorForId(created.id) });
    }

    return created;
  }

  async update(id: string, dto: UpdateUserDto): Promise<User> {
    await this.findById(id);

    const displayName = sanitizeDisplayName(dto.displayName);
    const color = dto.color ? normalizeHexColor(dto.color) : null;

    return this.repository.update(id, {
      ...(displayName ? { displayName } : {}),
      ...(color ? { color } : {}),
      ...(dto.email !== undefined ? { email: dto.email } : {}),
    });
  }

  async touch(id: string): Promise<void> {
    await this.repository.touch(id);
  }

  async softDelete(id: string): Promise<void> {
    await this.findById(id);
    await this.repository.softDelete(id);
    this.logger.info('user soft deleted', { context: 'UsersService', userId: id });
  }

  /** Reaps anonymous identities with no memberships left. Driven by the scheduler. */
  async purgeStaleAnonymous(olderThan: Date): Promise<number> {
    const stale = await this.repository.findStaleAnonymous(olderThan);
    if (stale.length === 0) return 0;

    const deleted = await this.repository.hardDeleteMany(stale.map((user) => user.id));
    this.logger.info('purged stale anonymous users', { context: 'UsersService', deleted });
    return deleted;
  }
}
