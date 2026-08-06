import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import type { Logger } from 'winston';

import { REQUEST_ID_HEADER } from '../constants/app.constants';

/** Uniform error envelope returned by every REST endpoint. */
export interface ErrorResponseBody {
  success: false;
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  path: string;
  method: string;
  requestId?: string;
  timestamp: string;
}

/**
 * Global HTTP exception filter.
 *
 * Guarantees three things:
 *  1. Every error leaves the API in the *same* shape, so the client has exactly
 *     one error branch to write.
 *  2. Prisma's low-level errors are translated into meaningful HTTP statuses
 *     instead of leaking as opaque 500s (and their `meta` — which can contain
 *     column values — never reaches the client in production).
 *  3. Every 5xx is logged with a stack trace and correlation id.
 *
 * `HttpAdapterHost` is used rather than the Express response object directly so
 * the filter keeps working if the platform is swapped for Fastify.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    // Non-HTTP contexts (WebSocket) are handled by WsExceptionFilter.
    if (host.getType() !== 'http') {
      throw exception;
    }

    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse();

    const { status, code, message, details } = this.normalize(exception);

    const body: ErrorResponseBody = {
      success: false,
      statusCode: status,
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      path: request?.url ?? 'unknown',
      method: request?.method ?? 'unknown',
      requestId: (request?.headers?.[REQUEST_ID_HEADER] as string | undefined) ?? undefined,
      timestamp: new Date().toISOString(),
    };

    const logMeta = {
      context: 'ExceptionFilter',
      statusCode: status,
      code,
      path: body.path,
      method: body.method,
      requestId: body.requestId,
    };

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(message, {
        ...logMeta,
        stack: exception instanceof Error ? exception.stack : undefined,
      });
    } else {
      this.logger.warn(message, logMeta);
    }

    httpAdapter.reply(response, body, status);
  }

  private normalize(exception: unknown): {
    status: number;
    code: string;
    message: string;
    details?: unknown;
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();

      if (typeof payload === 'string') {
        return { status, code: this.codeFromStatus(status), message: payload };
      }

      const record = payload as Record<string, unknown>;
      const rawMessage = record.message;
      return {
        status,
        code: (record.code as string) ?? this.codeFromStatus(status),
        message: Array.isArray(rawMessage)
          ? (rawMessage as string[]).join('; ')
          : ((rawMessage as string) ?? exception.message),
        details: record.details ?? (Array.isArray(rawMessage) ? rawMessage : undefined),
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.fromPrismaKnownError(exception);
    }

    if (exception instanceof Prisma.PrismaClientValidationError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'DATABASE_VALIDATION_ERROR',
        message: 'The request could not be processed against the database schema',
      };
    }

    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'DATABASE_UNAVAILABLE',
        message: 'The database is currently unreachable',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: exception instanceof Error ? exception.message : 'Unexpected internal error',
    };
  }

  private fromPrismaKnownError(error: Prisma.PrismaClientKnownRequestError): {
    status: number;
    code: string;
    message: string;
    details?: unknown;
  } {
    const target = (error.meta?.target as string[] | string | undefined) ?? undefined;

    switch (error.code) {
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          code: 'UNIQUE_CONSTRAINT_VIOLATION',
          message: 'A record with these values already exists',
          details: { fields: target },
        };
      case 'P2003':
        return {
          status: HttpStatus.BAD_REQUEST,
          code: 'FOREIGN_KEY_VIOLATION',
          message: 'A referenced record does not exist',
          details: { field: error.meta?.field_name },
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          code: 'RECORD_NOT_FOUND',
          message: 'The requested record does not exist',
        };
      case 'P2034':
        return {
          status: HttpStatus.CONFLICT,
          code: 'TRANSACTION_CONFLICT',
          message: 'Write conflict, please retry',
        };
      default:
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: `PRISMA_${error.code}`,
          message: 'Database request failed',
        };
    }
  }

  private codeFromStatus(status: number): string {
    return (
      HttpStatus[status as unknown as keyof typeof HttpStatus]?.toString() ?? 'UNKNOWN_ERROR'
    );
  }
}
