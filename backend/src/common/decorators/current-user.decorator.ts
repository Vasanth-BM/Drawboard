import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { Socket } from 'socket.io';

import type { SocketData } from '../../shared/types/socket-events';

/** Identity attached to a request by `OptionalJwtAuthGuard`. */
export interface AuthenticatedIdentity {
  userId: string;
  displayName: string;
  color: string;
}

export interface RequestWithIdentity extends Request {
  identity?: AuthenticatedIdentity;
}

/**
 * Injects the caller's identity into a controller handler.
 *
 * Works in both HTTP and WebSocket contexts so services never need to know
 * which transport they were reached through.
 */
export const CurrentUser = createParamDecorator(
  (key: keyof AuthenticatedIdentity | undefined, context: ExecutionContext) => {
    const identity: AuthenticatedIdentity | undefined =
      context.getType() === 'ws'
        ? identityFromSocket(context.switchToWs().getClient<Socket>())
        : context.switchToHttp().getRequest<RequestWithIdentity>().identity;

    if (!identity) return undefined;
    return key ? identity[key] : identity;
  },
);

const identityFromSocket = (client: Socket): AuthenticatedIdentity | undefined => {
  const data = client.data as SocketData | undefined;
  if (!data?.userId) return undefined;
  return { userId: data.userId, displayName: data.displayName, color: data.color };
};

/** Injects the raw `socket.data` bag inside a gateway handler. */
export const WsClientData = createParamDecorator((_: unknown, context: ExecutionContext) => {
  return context.switchToWs().getClient<Socket>().data as SocketData;
});
