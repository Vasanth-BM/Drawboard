import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { catchError, tap, throwError, type Observable } from 'rxjs';
import type { Request, Response } from 'express';
import type { Logger } from 'winston';

import { REQUEST_ID_HEADER } from '../constants/app.constants';

/** Requests slower than this are logged at `warn` as a performance signal. */
const SLOW_REQUEST_THRESHOLD_MS = 750;

/**
 * Structured access logging + latency metrics for every REST request.
 *
 * Deliberately logs *durations* rather than just "request received": latency is
 * the metric that tells you a board is degrading, and it costs nothing to
 * capture here.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const startedAt = process.hrtime.bigint();

    const base = {
      context: 'HTTP',
      method: request.method,
      path: request.originalUrl ?? request.url,
      requestId: request.headers[REQUEST_ID_HEADER] as string | undefined,
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    };

    const elapsedMs = (): number => Number(process.hrtime.bigint() - startedAt) / 1e6;

    return next.handle().pipe(
      tap(() => {
        const durationMs = Number(elapsedMs().toFixed(2));
        const meta = { ...base, statusCode: response.statusCode, durationMs };

        if (durationMs > SLOW_REQUEST_THRESHOLD_MS) {
          this.logger.warn(`slow request ${base.method} ${base.path}`, meta);
        } else {
          this.logger.info(`${base.method} ${base.path}`, meta);
        }
      }),
      catchError((error: unknown) => {
        this.logger.warn(`${base.method} ${base.path} failed`, {
          ...base,
          durationMs: Number(elapsedMs().toFixed(2)),
          error: error instanceof Error ? error.message : String(error),
        });
        return throwError(() => error);
      }),
    );
  }
}
