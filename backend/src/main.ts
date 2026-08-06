import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import compression from 'compression';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { RedisIoAdapter } from './modules/socket/adapters/redis-io.adapter';
import { buildSwaggerDocument } from './swagger';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Buffer startup logs until Winston is attached, so boot messages land in
    // the same structured stream as everything else instead of raw stdout.
    bufferLogs: true,
  });

  const config = app.get(AppConfigService);
  const logger = app.get(WINSTON_MODULE_NEST_PROVIDER);
  app.useLogger(logger);

  // ---------------------------------------------------------------------------
  // Security
  // ---------------------------------------------------------------------------
  app.use(
    helmet({
      // The API serves JSON and a Swagger page; CSP defaults would break the
      // Swagger UI assets without protecting an API that renders no HTML.
      contentSecurityPolicy: config.isProduction ? undefined : false,
      crossOriginEmbedderPolicy: false,
      // Browsers must be free to open a WebSocket to this origin from the app.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(compression());

  app.enableCors({
    origin: config.app.clientUrls,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 86_400,
  });

  // Correct client IPs behind a load balancer — required for rate limiting to
  // key on the user rather than on the proxy.
  app.set('trust proxy', 1);

  // ---------------------------------------------------------------------------
  // Routing
  // ---------------------------------------------------------------------------
  // Health is excluded from the version prefix: orchestrators, load balancers
  // and the container HEALTHCHECK all expect a stable, unversioned `/health`.
  app.setGlobalPrefix(`${config.app.apiPrefix}/v1`, {
    exclude: ['health', 'health/live', 'health/ready', 'health/metrics'],
  });

  // A second, explicit registration for the WebSocket payload pipe's HTTP twin.
  // (The global APP_PIPE in AppModule covers DI-managed contexts; this covers
  // anything constructed outside the container.)
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );

  // ---------------------------------------------------------------------------
  // WebSockets
  // ---------------------------------------------------------------------------
  const redisAdapter = new RedisIoAdapter(app, config);
  await redisAdapter.connectToRedis();
  app.useWebSocketAdapter(redisAdapter);

  // ---------------------------------------------------------------------------
  // API documentation
  // ---------------------------------------------------------------------------
  if (config.app.swaggerEnabled) {
    const document = buildSwaggerDocument(app, config);
    SwaggerModule.setup(`${config.app.apiPrefix}/docs`, app, document, {
      jsonDocumentUrl: `${config.app.apiPrefix}/docs-json`,
      swaggerOptions: {
        persistAuthorization: true,
        tagsSorter: 'alpha',
        operationsSorter: 'alpha',
        docExpansion: 'list',
      },
      customSiteTitle: 'DrawBoard API',
    });
  }

  // ---------------------------------------------------------------------------
  // Graceful shutdown
  // ---------------------------------------------------------------------------
  // Lets Nest run `onModuleDestroy`/`beforeApplicationShutdown` hooks so Prisma
  // drains its pool and Socket.IO closes connections cleanly, instead of a
  // rolling deploy severing in-flight work.
  app.enableShutdownHooks();

  const shutdown = async (signal: string): Promise<void> => {
    Logger.log(`${signal} received — shutting down gracefully`, 'Bootstrap');
    try {
      await redisAdapter.disconnect();
      await app.close();
      process.exit(0);
    } catch (error) {
      Logger.error(`Error during shutdown: ${String(error)}`, 'Bootstrap');
      process.exit(1);
    }
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => void shutdown(signal));
  }

  process.on('unhandledRejection', (reason) => {
    Logger.error(`Unhandled promise rejection: ${String(reason)}`, 'Bootstrap');
  });

  // ---------------------------------------------------------------------------
  // Listen
  // ---------------------------------------------------------------------------
  // 0.0.0.0 rather than the default localhost, or the container would only be
  // reachable from inside itself.
  await app.listen(config.app.port, '0.0.0.0');

  Logger.log(`DrawBoard API listening on http://0.0.0.0:${config.app.port}`, 'Bootstrap');
  Logger.log(`REST base:  /${config.app.apiPrefix}/v1`, 'Bootstrap');
  Logger.log(`WebSocket:  /board`, 'Bootstrap');
  if (config.app.swaggerEnabled) {
    Logger.log(`Swagger:    /${config.app.apiPrefix}/docs`, 'Bootstrap');
  }
  Logger.log(`Redis:      ${config.redis.enabled ? 'enabled' : 'disabled (single node)'}`, 'Bootstrap');
}

void bootstrap();
