import { ArgumentsHost, Catch, HttpException, HttpStatus, Inject } from '@nestjs/common';
import { BaseWsExceptionFilter, WsException } from '@nestjs/websockets';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Prisma } from '@prisma/client';
import type { Socket } from 'socket.io';
import type { Logger } from 'winston';

import { ServerEvent, type SocketExceptionPayload } from '../../shared/types/socket-events';

/**
 * Global WebSocket exception filter.
 *
 * A throw inside a `@SubscribeMessage` handler must never take the connection
 * down: the client would reconnect, re-sync, and the user would see the board
 * flicker. Instead every failure is converted into a single `exception` frame
 * delivered to the offending socket only, and the connection stays open.
 */
@Catch()
export class WsExceptionFilter extends BaseWsExceptionFilter {
  constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {
    super();
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'ws') {
      throw exception;
    }

    const client = host.switchToWs().getClient<Socket>();
    const event = (host.switchToWs().getPattern?.() as string | undefined) ?? 'unknown';
    const { statusCode, code, message, details } = this.normalize(exception);

    const payload: SocketExceptionPayload = {
      event,
      statusCode,
      code,
      message,
      details,
      timestamp: new Date().toISOString(),
    };

    const meta = {
      context: 'WsExceptionFilter',
      event,
      socketId: client?.id,
      userId: client?.data?.userId,
      roomId: client?.data?.roomId,
      code,
    };

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(message, {
        ...meta,
        stack: exception instanceof Error ? exception.stack : undefined,
      });
    } else {
      this.logger.warn(message, meta);
    }

    // `client.emit` can itself throw if the socket died mid-handler.
    try {
      client?.emit(ServerEvent.EXCEPTION, payload);
    } catch {
      /* connection already gone — nothing to report to */
    }
  }

  private normalize(exception: unknown): {
    statusCode: number;
    code: string;
    message: string;
    details?: unknown;
  } {
    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      if (typeof response === 'string') {
        return { statusCode: exception.getStatus(), code: 'ERROR', message: response };
      }
      const record = response as Record<string, unknown>;
      const rawMessage = record.message;
      return {
        statusCode: exception.getStatus(),
        code: (record.code as string) ?? 'ERROR',
        message: Array.isArray(rawMessage)
          ? (rawMessage as string[]).join('; ')
          : ((rawMessage as string) ?? exception.message),
        details: record.details ?? (Array.isArray(rawMessage) ? rawMessage : undefined),
      };
    }

    if (exception instanceof WsException) {
      const error = exception.getError();

      if (typeof error === 'string') {
        return { statusCode: HttpStatus.BAD_REQUEST, code: 'WS_ERROR', message: error };
      }

      // Guards and the validation pipe throw structured errors; unwrap them so
      // `code` and `details` land in their own fields rather than being
      // JSON-stringified into the human-readable message.
      const record = error as Record<string, unknown>;
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        code: (record.code as string) ?? 'WS_ERROR',
        message: (record.message as string) ?? 'Socket request failed',
        details: record.details,
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return {
        statusCode: exception.code === 'P2025' ? HttpStatus.NOT_FOUND : HttpStatus.BAD_REQUEST,
        code: `PRISMA_${exception.code}`,
        message: 'Database request failed',
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: exception instanceof Error ? exception.message : 'Unexpected socket error',
    };
  }
}
