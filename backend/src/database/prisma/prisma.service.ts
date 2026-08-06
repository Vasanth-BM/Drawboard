import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { Logger } from 'winston';

import { AppConfigService } from '../../config/app-config.service';

/** Queries slower than this are surfaced as a performance warning. */
const SLOW_QUERY_THRESHOLD_MS = 300;

/**
 * Connection pool size.
 *
 * Sized against Postgres' default `max_connections` of 100, leaving headroom
 * for migrations, psql sessions and a few replicas. Raise it in tandem with the
 * database's own limit, never past it.
 */
const DATABASE_POOL_SIZE = 10;

/** Transient Postgres/Prisma failures that are safe to retry. */
const RETRYABLE_PRISMA_CODES = new Set([
  'P2034', // write conflict / deadlock
  'P1001', // can't reach database
  'P1002', // database timed out
  'P1017', // server closed the connection
]);

/**
 * Application-wide Prisma client.
 *
 * Responsibilities beyond `new PrismaClient()`:
 *  - lifecycle binding to the Nest container (connect on boot, disconnect on
 *    shutdown) so a rolling deploy drains cleanly instead of dropping queries;
 *  - query instrumentation, including slow-query warnings;
 *  - a small retry wrapper for interactive transactions, because serialization
 *    conflicts are *expected* on a hot board (many clients incrementing the
 *    same `strokeSequence`) and should not surface to the user.
 */
@Injectable()
export class PrismaService
  extends PrismaClient<Prisma.PrismaClientOptions, 'query' | 'warn' | 'error'>
  implements OnModuleInit, OnModuleDestroy
{
  constructor(
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {
    super({
      // Prisma 7 replaced the `datasources` option with driver adapters: the
      // client no longer owns a connection, it borrows a `pg` pool. That is why
      // the pool is sized here — these limits belong to the application, not to
      // the schema.
      adapter: new PrismaPg({
        connectionString: config.database.url,
        max: DATABASE_POOL_SIZE,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
      }),
      errorFormat: config.isProduction ? 'minimal' : 'pretty',
      log: [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
    });
  }

  async onModuleInit(): Promise<void> {
    this.registerLogging();
    await this.$connect();
    this.logger.info('Prisma connected', { context: 'PrismaService' });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.info('Prisma disconnected', { context: 'PrismaService' });
  }

  private registerLogging(): void {
    this.$on('query', (event) => {
      if (event.duration >= SLOW_QUERY_THRESHOLD_MS) {
        this.logger.warn('slow query', {
          context: 'PrismaService',
          durationMs: event.duration,
          query: event.query,
        });
        return;
      }

      if (!this.config.isProduction) {
        this.logger.debug('query', {
          context: 'PrismaService',
          durationMs: event.duration,
          query: event.query,
        });
      }
    });

    this.$on('warn', (event) =>
      this.logger.warn(event.message, { context: 'PrismaService', target: event.target }),
    );

    this.$on('error', (event) =>
      this.logger.error(event.message, { context: 'PrismaService', target: event.target }),
    );
  }

  /**
   * Runs an interactive transaction, retrying transient conflicts with
   * exponential backoff + jitter.
   *
   * Jitter matters: without it, N clients that conflicted at the same instant
   * retry at the same instant and conflict again.
   */
  async transaction<T>(
    handler: (tx: Prisma.TransactionClient) => Promise<T>,
    options: { retries?: number; timeout?: number; maxWait?: number } = {},
  ): Promise<T> {
    const { retries = 3, timeout = 10_000, maxWait = 5_000 } = options;
    let lastError: unknown;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await this.$transaction(handler, { timeout, maxWait });
      } catch (error) {
        lastError = error;

        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          RETRYABLE_PRISMA_CODES.has(error.code);

        if (!retryable || attempt === retries) break;

        const backoff = 2 ** attempt * 25 + Math.random() * 25;
        this.logger.warn('retrying transaction', {
          context: 'PrismaService',
          attempt: attempt + 1,
          backoffMs: Math.round(backoff),
        });
        await new Promise((resolve) => setTimeout(resolve, backoff));
      }
    }

    throw lastError;
  }

  /** Lightweight liveness probe used by the health module. */
  async ping(): Promise<boolean> {
    await this.$queryRaw`SELECT 1`;
    return true;
  }

  /**
   * Truncates every table. Test-only — guarded so it can never run against a
   * real database by accident.
   */
  async truncateAll(): Promise<void> {
    if (this.config.app.env === 'production') {
      throw new Error('truncateAll() is not allowed in production');
    }

    const tables = Prisma.dmmf.datamodel.models.map((model) => `"${model.dbName ?? model.name}"`);
    await this.$executeRawUnsafe(`TRUNCATE TABLE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
  }
}
