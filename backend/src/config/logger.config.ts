import { join } from 'node:path';

import { utilities as nestWinstonUtilities } from 'nest-winston';
import * as winston from 'winston';
import type { WinstonModuleOptions } from 'nest-winston';
import 'winston-daily-rotate-file';

import type { Configuration } from './configuration';

const SERVICE_NAME = 'drawboard-api';

/**
 * Builds the Winston options used by `WinstonModule.forRootAsync`.
 *
 * Development gets a colourised, human readable console transport; production
 * gets structured JSON on stdout (so a log shipper can parse it) plus optional
 * rotating files for environments without a shipper.
 */
export const buildLoggerOptions = (config: Configuration): WinstonModuleOptions => {
  const isProduction = config.app.env === 'production';
  const transports: winston.transport[] = [];

  transports.push(
    new winston.transports.Console({
      level: config.logger.level,
      handleExceptions: true,
      format: isProduction
        ? winston.format.combine(
            winston.format.timestamp(),
            winston.format.errors({ stack: true }),
            winston.format.json(),
          )
        : winston.format.combine(
            winston.format.timestamp({ format: 'HH:mm:ss.SSS' }),
            winston.format.errors({ stack: true }),
            winston.format.ms(),
            nestWinstonUtilities.format.nestLike(SERVICE_NAME, {
              colors: true,
              prettyPrint: true,
              processId: true,
            }),
          ),
    }),
  );

  if (config.logger.toFile) {
    const fileFormat = winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json(),
    );

    transports.push(
      new winston.transports.DailyRotateFile({
        dirname: join(process.cwd(), config.logger.dir),
        filename: 'application-%DATE%.log',
        datePattern: 'YYYY-MM-DD',
        zippedArchive: true,
        maxSize: '20m',
        maxFiles: '14d',
        level: config.logger.level,
        format: fileFormat,
      }),
      new winston.transports.DailyRotateFile({
        dirname: join(process.cwd(), config.logger.dir),
        filename: 'error-%DATE%.log',
        datePattern: 'YYYY-MM-DD',
        zippedArchive: true,
        maxSize: '20m',
        maxFiles: '30d',
        level: 'error',
        format: fileFormat,
      }),
    );
  }

  return {
    level: config.logger.level,
    defaultMeta: { service: SERVICE_NAME, env: config.app.env },
    exitOnError: false,
    silent: config.app.env === 'test',
    transports,
  };
};
