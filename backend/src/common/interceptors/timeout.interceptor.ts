import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  RequestTimeoutException,
} from '@nestjs/common';
import { catchError, throwError, timeout, TimeoutError, type Observable } from 'rxjs';

import { REQUEST_TIMEOUT_MS } from '../constants/app.constants';

/**
 * Caps how long a REST request may occupy a connection.
 *
 * Without this, a stalled database query holds a socket open until the client
 * or an upstream proxy gives up — which in turn keeps a Prisma pool connection
 * checked out. Failing fast keeps the pool healthy under partial outages.
 */
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  constructor(private readonly timeoutMs: number = REQUEST_TIMEOUT_MS) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    return next.handle().pipe(
      timeout(this.timeoutMs),
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof TimeoutError
            ? new RequestTimeoutException('The request took too long to complete')
            : error,
        ),
      ),
    );
  }
}
