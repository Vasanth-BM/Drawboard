import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { SocketModule } from '../socket/socket.module';
import { HealthController } from './health.controller';
import { PrismaHealthIndicator } from './prisma.health-indicator';

/**
 * Health and observability.
 *
 * Imports `SocketModule` for read-only access to live gateway metrics —
 * connection counts are one of the first things you want when diagnosing a
 * realtime service.
 */
@Module({
  imports: [
    TerminusModule.forRoot({
      // Probes must answer even while the app is draining, otherwise a rolling
      // deploy looks like an outage to the load balancer.
      gracefulShutdownTimeoutMs: 1_000,
    }),
    SocketModule,
  ],
  controllers: [HealthController],
  providers: [PrismaHealthIndicator],
})
export class HealthModule {}
