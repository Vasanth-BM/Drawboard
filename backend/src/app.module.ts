import {
  BadRequestException,
  MiddlewareConsumer,
  Module,
  NestModule,
  ValidationPipe,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE, Reflector } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { WinstonModule } from 'nest-winston';

import { REQUEST_TIMEOUT_MS } from './common/constants/app.constants';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { TimeoutInterceptor } from './common/interceptors/timeout.interceptor';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { RequestIdMiddleware } from './common/middlewares/request-id.middleware';
import { flattenValidationErrors } from './common/pipes/ws-validation.pipe';
import { AppConfigModule } from './config/config.module';
import { AppConfigService } from './config/app-config.service';
import { configuration } from './config/configuration';
import { buildLoggerOptions } from './config/logger.config';
import { PrismaModule } from './database/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { DrawingModule } from './modules/drawing/drawing.module';
import { HealthModule } from './modules/health/health.module';
import { RoomModule } from './modules/room/room.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { SocketModule } from './modules/socket/socket.module';
import { UsersModule } from './modules/users/users.module';
import { SharedModule } from './shared/shared.module';

/**
 * Application composition root.
 *
 * Cross-cutting behaviour is registered here as `APP_*` providers rather than
 * via `app.useGlobalX()` in `main.ts`. The difference matters: providers
 * registered through the DI container can inject their own dependencies (the
 * logger, the reflector, configuration), and they are active in end-to-end
 * tests that build the module without ever running `main.ts`.
 */
@Module({
  imports: [
    AppConfigModule,
    SharedModule,

    // Winston is configured from the same `configuration()` factory the rest of
    // the app uses, so log level and format follow the environment contract.
    WinstonModule.forRoot(buildLoggerOptions(configuration())),

    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [{ ttl: config.throttle.ttl, limit: config.throttle.limit }],
      }),
    }),

    PrismaModule,

    // Feature modules.
    AuthModule,
    UsersModule,
    RoomModule,
    DrawingModule,
    SocketModule,
    SchedulerModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: () =>
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
          transformOptions: { enableImplicitConversion: false },
          // Must return an *exception instance*: Nest rethrows whatever this
          // produces, and a plain object would surface as a 500 instead of a
          // 400. Reports every invalid field at once rather than one per round
          // trip.
          exceptionFactory: (errors) =>
            new BadRequestException({
              code: 'VALIDATION_FAILED',
              message: 'Request validation failed',
              details: flattenValidationErrors(errors),
            }),
        }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    {
      provide: APP_INTERCEPTOR,
      useFactory: (reflector: Reflector) => new TransformInterceptor(reflector),
      inject: [Reflector],
    },
    // Instantiated via a factory, not `useClass`: its constructor takes a
    // `number` with a default, and Nest would try to resolve `Number` as a
    // provider rather than honour the default.
    { provide: APP_INTERCEPTOR, useFactory: () => new TimeoutInterceptor(REQUEST_TIMEOUT_MS) },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*path');
  }
}
