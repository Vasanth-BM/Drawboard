/**
 * Typed application configuration.
 *
 * Everything the app needs is read from `process.env` exactly once, here, and
 * exposed through a strongly typed tree. No other file in the codebase should
 * touch `process.env` directly — that keeps configuration testable and makes
 * the full surface of the environment contract discoverable in one place.
 */

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  apiPrefix: string;
  clientUrls: string[];
  swaggerEnabled: boolean;
}

export interface DatabaseConfig {
  url: string;
}

export interface RedisConfig {
  url: string | null;
  enabled: boolean;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtExpiresIn: string;
}

export interface RoomConfig {
  expirationMinutes: number;
  cleanupCron: string;
  codeLength: number;
  snapshotIntervalMinutes: number;
  snapshotMinStrokes: number;
  snapshotRetention: number;
}

export interface DrawingConfig {
  maxPointsPerStroke: number;
  maxStrokesPerRoom: number;
  maxBrushSize: number;
  normalizeStrokePoints: boolean;
}

export interface ThrottleConfig {
  ttl: number;
  limit: number;
  wsEventsPerSecond: number;
}

export interface LoggerConfig {
  level: string;
  toFile: boolean;
  dir: string;
}

export interface Configuration {
  app: AppConfig;
  database: DatabaseConfig;
  redis: RedisConfig;
  auth: AuthConfig;
  room: RoomConfig;
  drawing: DrawingConfig;
  throttle: ThrottleConfig;
  logger: LoggerConfig;
}

const toInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toBool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
};

const toList = (value: string | undefined, fallback: string[]): string[] => {
  if (!value) return fallback;
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
};

export const configuration = (): Configuration => ({
  app: {
    env: (process.env.NODE_ENV as AppConfig['env']) ?? 'development',
    port: toInt(process.env.PORT, 4000),
    apiPrefix: process.env.API_PREFIX ?? 'api',
    clientUrls: toList(process.env.CLIENT_URL, ['http://localhost:3000']),
    swaggerEnabled: toBool(process.env.SWAGGER_ENABLED, process.env.NODE_ENV !== 'production'),
  },
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  redis: {
    url: process.env.REDIS_URL?.trim() ? process.env.REDIS_URL.trim() : null,
    enabled: Boolean(process.env.REDIS_URL?.trim()),
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET ?? 'insecure-development-secret-change-me-now',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  },
  room: {
    expirationMinutes: toInt(process.env.ROOM_EXPIRATION_MINUTES, 30),
    cleanupCron: process.env.ROOM_CLEANUP_CRON ?? '*/5 * * * *',
    codeLength: Math.min(8, Math.max(6, toInt(process.env.ROOM_CODE_LENGTH, 6))),
    snapshotIntervalMinutes: toInt(process.env.SNAPSHOT_INTERVAL_MINUTES, 5),
    snapshotMinStrokes: toInt(process.env.SNAPSHOT_MIN_STROKES, 25),
    snapshotRetention: toInt(process.env.SNAPSHOT_RETENTION, 3),
  },
  drawing: {
    maxPointsPerStroke: toInt(process.env.MAX_POINTS_PER_STROKE, 4000),
    maxStrokesPerRoom: toInt(process.env.MAX_STROKES_PER_ROOM, 20000),
    maxBrushSize: toInt(process.env.MAX_BRUSH_SIZE, 120),
    normalizeStrokePoints: toBool(process.env.STROKE_POINT_NORMALIZATION, false),
  },
  throttle: {
    ttl: toInt(process.env.THROTTLE_TTL, 60_000),
    limit: toInt(process.env.THROTTLE_LIMIT, 120),
    wsEventsPerSecond: toInt(process.env.WS_EVENTS_PER_SECOND, 240),
  },
  logger: {
    level: process.env.LOG_LEVEL ?? 'debug',
    toFile: toBool(process.env.LOG_TO_FILE, false),
    dir: process.env.LOG_DIR ?? 'logs',
  },
});

export type ConfigKey = keyof Configuration;
