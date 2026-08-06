import { ArgumentMetadata, Injectable, ValidationPipe } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import type { ValidationError } from 'class-validator';

/**
 * Validation pipe for WebSocket payloads.
 *
 * The default `ValidationPipe` throws `BadRequestException`, which is an HTTP
 * concept; inside a gateway that produces confusing output. This subclass keeps
 * all the same transform/whitelist behaviour but raises the failure as a
 * structured `WsException` that `WsExceptionFilter` turns into an `exception`
 * frame.
 *
 * `whitelist` + `forbidNonWhitelisted` are on by default: a socket payload is
 * completely untrusted input, and silently accepting unknown keys is how
 * mass-assignment bugs happen.
 */
@Injectable()
export class WsValidationPipe extends ValidationPipe {
  constructor() {
    super({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      transformOptions: { enableImplicitConversion: false },
      exceptionFactory: (errors: ValidationError[]) =>
        new WsException({
          code: 'VALIDATION_FAILED',
          message: 'Invalid socket payload',
          details: flattenValidationErrors(errors),
        }),
    });
  }

  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    // Socket.IO delivers `undefined` when a client emits with no payload; let
    // the DTO's own required-field rules produce the error message.
    return super.transform(value ?? {}, metadata);
  }
}

/** Flattens nested class-validator errors into `field: message` strings. */
export const flattenValidationErrors = (errors: ValidationError[], parent = ''): string[] => {
  const messages: string[] = [];

  for (const error of errors) {
    const path = parent ? `${parent}.${error.property}` : error.property;

    if (error.constraints) {
      for (const message of Object.values(error.constraints)) {
        messages.push(`${path}: ${message}`);
      }
    }

    if (error.children?.length) {
      messages.push(...flattenValidationErrors(error.children, path));
    }
  }

  return messages;
};
