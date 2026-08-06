import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type {
  AppConfig,
  AuthConfig,
  Configuration,
  DatabaseConfig,
  DrawingConfig,
  LoggerConfig,
  RedisConfig,
  RoomConfig,
  ThrottleConfig,
} from './configuration';

/**
 * Thin, fully typed facade over Nest's `ConfigService`.
 *
 * Consumers inject this instead of `ConfigService` so that a typo in a config
 * key is a compile error rather than an `undefined` at runtime.
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Configuration, true>) {}

  private section<K extends keyof Configuration>(key: K): Configuration[K] {
    return this.config.get(key, { infer: true }) as Configuration[K];
  }

  get app(): AppConfig {
    return this.section('app');
  }

  get database(): DatabaseConfig {
    return this.section('database');
  }

  get redis(): RedisConfig {
    return this.section('redis');
  }

  get auth(): AuthConfig {
    return this.section('auth');
  }

  get room(): RoomConfig {
    return this.section('room');
  }

  get drawing(): DrawingConfig {
    return this.section('drawing');
  }

  get throttle(): ThrottleConfig {
    return this.section('throttle');
  }

  get logger(): LoggerConfig {
    return this.section('logger');
  }

  get isProduction(): boolean {
    return this.app.env === 'production';
  }

  get isTest(): boolean {
    return this.app.env === 'test';
  }
}
