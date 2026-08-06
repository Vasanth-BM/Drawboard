import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';

import { NO_TRANSFORM_KEY } from '../decorators/no-transform.decorator';

/** Success envelope mirroring `ErrorResponseBody`. */
export interface ApiResponseEnvelope<T> {
  success: true;
  data: T;
  timestamp: string;
}

/**
 * Wraps successful REST responses in a stable envelope.
 *
 * Together with `AllExceptionsFilter` this means the client can discriminate on
 * a single `success` boolean instead of inspecting HTTP status codes in every
 * call site. Handlers marked `@NoTransform()` pass through untouched.
 */
@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, T | ApiResponseEnvelope<T>> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<T | ApiResponseEnvelope<T>> {
    const skip = this.reflector.getAllAndOverride<boolean>(NO_TRANSFORM_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (skip || context.getType() !== 'http') {
      return next.handle();
    }

    return next.handle().pipe(
      map((data) => ({
        success: true as const,
        data,
        timestamp: new Date().toISOString(),
      })),
    );
  }
}
