import * as Joi from 'joi';

/**
 * Fail-fast environment validation.
 *
 * The process must refuse to boot with a broken environment rather than crash
 * later under load — a missing DATABASE_URL should be a startup error, not a
 * 500 on the first request.
 */
export const validationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(4000),
  API_PREFIX: Joi.string().default('api'),
  CLIENT_URL: Joi.string().default('http://localhost:3000'),
  SWAGGER_ENABLED: Joi.boolean().truthy('true').falsy('false').optional(),

  DATABASE_URL: Joi.string().uri({ scheme: ['postgres', 'postgresql'] }).required(),
  REDIS_URL: Joi.string().allow('').optional(),

  JWT_SECRET: Joi.string()
    .min(16)
    .required()
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.string()
        .min(32)
        .invalid('change-me-in-production-please-use-32-chars-minimum')
        .messages({ 'any.invalid': 'JWT_SECRET must be changed for production deployments' }),
    }),
  // `jsonwebtoken` accepts either a number of seconds or a `<n><unit>` string;
  // anything else silently produces a token that never expires.
  JWT_EXPIRES_IN: Joi.string()
    .pattern(/^\d+[smhd]$/)
    .default('7d')
    .messages({ 'string.pattern.base': 'JWT_EXPIRES_IN must look like 30m, 12h or 7d' }),

  ROOM_EXPIRATION_MINUTES: Joi.number().integer().min(1).default(30),
  ROOM_CLEANUP_CRON: Joi.string().default('*/5 * * * *'),
  ROOM_CODE_LENGTH: Joi.number().integer().min(6).max(8).default(6),
  SNAPSHOT_INTERVAL_MINUTES: Joi.number().integer().min(1).default(5),
  SNAPSHOT_MIN_STROKES: Joi.number().integer().min(1).default(25),
  SNAPSHOT_RETENTION: Joi.number().integer().min(1).default(3),

  MAX_POINTS_PER_STROKE: Joi.number().integer().min(2).max(50_000).default(4000),
  MAX_STROKES_PER_ROOM: Joi.number().integer().min(1).default(20_000),
  MAX_BRUSH_SIZE: Joi.number().min(1).max(500).default(120),
  STROKE_POINT_NORMALIZATION: Joi.boolean().truthy('true').falsy('false').default(false),

  THROTTLE_TTL: Joi.number().integer().min(1000).default(60_000),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(120),
  WS_EVENTS_PER_SECOND: Joi.number().integer().min(1).default(240),

  LOG_LEVEL: Joi.string()
    .valid('error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly')
    .default('debug'),
  LOG_TO_FILE: Joi.boolean().truthy('true').falsy('false').default(false),
  LOG_DIR: Joi.string().default('logs'),
});
