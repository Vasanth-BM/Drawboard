import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  MemoryHealthIndicator,
  type HealthCheckResult,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';

import { NoTransform } from '../../common/decorators/no-transform.decorator';
import { PresenceService, type GatewayMetrics } from '../socket/services/presence.service';
import { PrismaHealthIndicator } from './prisma.health-indicator';

/**
 * Health endpoints.
 *
 * Three distinct probes, because orchestrators ask three different questions:
 *
 *  * `/health/live`  — is the process alive? Never touches a dependency, so a
 *    database blip cannot get a perfectly healthy container killed.
 *  * `/health/ready` — can it serve traffic? Checks the database, so a replica
 *    that lost its connection is pulled from the load balancer.
 *  * `/health`       — the full picture, for humans and dashboards.
 *
 * All three are `@NoTransform()`: probes expect Terminus' native body, not the
 * application's `{ success, data }` envelope. They also skip rate limiting —
 * throttling a liveness probe is how a busy service gets restarted.
 */
@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaIndicator: PrismaHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
    private readonly presence: PresenceService,
  ) {}

  @Get()
  @HealthCheck()
  @NoTransform()
  @ApiOperation({
    summary: 'Full health check',
    description: 'Database connectivity plus process memory. Returns 503 when any check fails.',
  })
  check(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.prismaIndicator.isHealthy('database'),
      // Heap ceiling sits below a typical 512 MB container limit so the alert
      // fires before the OOM killer does.
      () => this.memory.checkHeap('memory_heap', 400 * 1024 * 1024),
      () => this.memory.checkRSS('memory_rss', 800 * 1024 * 1024),
    ]);
  }

  @Get('live')
  @NoTransform()
  @ApiOperation({ summary: 'Liveness probe', description: 'Process is running. Checks no dependencies.' })
  live(): { status: 'ok'; uptimeSeconds: number; timestamp: string } {
    return {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @HealthCheck()
  @NoTransform()
  @ApiOperation({ summary: 'Readiness probe', description: 'Dependencies required to serve traffic are reachable.' })
  ready(): Promise<HealthCheckResult> {
    return this.health.check([() => this.prismaIndicator.isHealthy('database')]);
  }

  @Get('metrics')
  @NoTransform()
  @ApiExcludeEndpoint()
  metrics(): GatewayMetrics & { uptimeSeconds: number; memory: NodeJS.MemoryUsage } {
    return {
      ...this.presence.getMetrics(),
      uptimeSeconds: Math.floor(process.uptime()),
      memory: process.memoryUsage(),
    };
  }
}
