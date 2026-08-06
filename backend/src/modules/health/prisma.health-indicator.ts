import { Injectable } from '@nestjs/common';
import { HealthCheckError, HealthIndicator, type HealthIndicatorResult } from '@nestjs/terminus';

import { PrismaService } from '../../database/prisma/prisma.service';

/** A database that takes longer than this to answer `SELECT 1` is unhealthy. */
const PING_TIMEOUT_MS = 2_000;

/**
 * Database liveness probe.
 *
 * Reports *latency* as well as up/down: a database answering in 900 ms is
 * technically "up" while the application is already unusable, and that is
 * exactly the signal an operator needs before it becomes an outage.
 */
@Injectable()
export class PrismaHealthIndicator extends HealthIndicator {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async isHealthy(key = 'database'): Promise<HealthIndicatorResult> {
    const startedAt = Date.now();

    try {
      await Promise.race([
        this.prisma.ping(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`ping exceeded ${PING_TIMEOUT_MS}ms`)), PING_TIMEOUT_MS),
        ),
      ]);

      return this.getStatus(key, true, { responseTimeMs: Date.now() - startedAt });
    } catch (error) {
      const result = this.getStatus(key, false, {
        responseTimeMs: Date.now() - startedAt,
        message: error instanceof Error ? error.message : String(error),
      });
      throw new HealthCheckError('Database check failed', result);
    }
  }
}
