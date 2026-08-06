import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';

import {
  SOCKET_MAX_HTTP_BUFFER_SIZE,
  SOCKET_PING_INTERVAL_MS,
  SOCKET_PING_TIMEOUT_MS,
} from '../../../common/constants/app.constants';
import { AppConfigService } from '../../../config/app-config.service';

/**
 * Socket.IO adapter with optional Redis fan-out.
 *
 * A single Node process holds its rooms in memory, so a second replica would
 * never see the first replica's broadcasts — two users on the same board would
 * simply not see each other. The Redis adapter republishes every room emit
 * across the cluster, which is what makes horizontal scaling possible.
 *
 * Redis is genuinely optional: with `REDIS_URL` unset the server runs on the
 * default in-memory adapter, which is correct for a single node and removes a
 * dependency from local development.
 */
export class RedisIoAdapter extends IoAdapter {
  private static readonly logger = new Logger(RedisIoAdapter.name);
  private adapterConstructor?: ReturnType<typeof createAdapter>;
  private clients: Redis[] = [];

  constructor(
    app: INestApplicationContext,
    private readonly config: AppConfigService,
  ) {
    super(app);
  }

  /**
   * Establishes the pub/sub pair.
   *
   * Two connections are required, not one: a Redis client in subscribe mode
   * cannot issue publish commands.
   */
  async connectToRedis(): Promise<boolean> {
    const url = this.config.redis.url;
    if (!url) {
      RedisIoAdapter.logger.log('REDIS_URL not set — using the in-memory adapter (single node)');
      return false;
    }

    const options = {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      // Reconnect with backoff instead of hammering a Redis that is restarting.
      retryStrategy: (times: number) => Math.min(times * 200, 5_000),
    } as const;

    const pubClient = new Redis(url, options);
    const subClient = pubClient.duplicate();
    this.clients = [pubClient, subClient];

    for (const client of this.clients) {
      client.on('error', (error: Error) =>
        RedisIoAdapter.logger.error(`Redis adapter error: ${error.message}`),
      );
    }

    try {
      await Promise.all([pubClient.connect(), subClient.connect()]);
      this.adapterConstructor = createAdapter(pubClient, subClient, { key: 'drawboard' });
      RedisIoAdapter.logger.log('Socket.IO Redis adapter connected — horizontal scaling enabled');
      return true;
    } catch (error) {
      // Degrade instead of refusing to boot: a single node with no fan-out is
      // still a working application, and a hard failure here would turn a Redis
      // outage into a total outage.
      RedisIoAdapter.logger.error(
        `Redis adapter unavailable, falling back to in-memory: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      await this.disconnect();
      return false;
    }
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server: Server = super.createIOServer(port, {
      ...options,
      cors: {
        origin: this.config.app.clientUrls,
        credentials: true,
        methods: ['GET', 'POST'],
      },
      pingInterval: SOCKET_PING_INTERVAL_MS,
      pingTimeout: SOCKET_PING_TIMEOUT_MS,
      maxHttpBufferSize: SOCKET_MAX_HTTP_BUFFER_SIZE,
      // Frames are small JSON objects; compressing them costs more CPU than the
      // bytes it saves, and adds latency to the one path that cannot afford it.
      perMessageDeflate: false,
      transports: ['websocket', 'polling'],
    });

    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }

    return server;
  }

  /** Closes the Redis connections during graceful shutdown. */
  async disconnect(): Promise<void> {
    await Promise.allSettled(this.clients.map((client) => client.quit()));
    this.clients = [];
    this.adapterConstructor = undefined;
  }
}
