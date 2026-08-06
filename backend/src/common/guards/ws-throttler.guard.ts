import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import type { Socket } from 'socket.io';

import { AppConfigService } from '../../config/app-config.service';

interface Bucket {
  tokens: number;
  lastRefillAt: number;
}

/**
 * Per-socket token bucket rate limiter.
 *
 * `@nestjs/throttler` is HTTP-oriented (it keys on IP and needs a request
 * object), and drawing traffic is far too bursty for a fixed window anyway: a
 * fast stroke legitimately emits ~60 `draw-move` frames per second, then the
 * socket goes quiet. A token bucket absorbs those bursts while still capping
 * sustained throughput, so a malicious client cannot flood the room.
 *
 * State is intentionally per-process and in-memory: a socket is pinned to one
 * node for its lifetime, so there is nothing to share across the cluster.
 */
@Injectable()
export class WsThrottlerGuard implements CanActivate {
  private readonly buckets = new WeakMap<Socket, Bucket>();

  constructor(private readonly config: AppConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'ws') return true;

    const client = context.switchToWs().getClient<Socket>();
    const ratePerSecond = this.config.throttle.wsEventsPerSecond;
    // Allow a one-second burst on top of the sustained rate.
    const capacity = ratePerSecond * 2;
    const now = Date.now();

    let bucket = this.buckets.get(client);
    if (!bucket) {
      bucket = { tokens: capacity, lastRefillAt: now };
      this.buckets.set(client, bucket);
    }

    const elapsedSeconds = (now - bucket.lastRefillAt) / 1000;
    if (elapsedSeconds > 0) {
      bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSeconds * ratePerSecond);
      bucket.lastRefillAt = now;
    }

    if (bucket.tokens < 1) {
      throw new WsException({
        code: 'RATE_LIMIT_EXCEEDED',
        message: `Too many events — the limit is ${ratePerSecond} per second`,
      });
    }

    bucket.tokens -= 1;
    return true;
  }
}
