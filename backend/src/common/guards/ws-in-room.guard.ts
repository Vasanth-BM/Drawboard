import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import type { Socket } from 'socket.io';

import type { SocketData } from '../../shared/types/socket-events';

/**
 * Authorises board mutations against the *server's* view of membership.
 *
 * Every drawing payload carries a `roomId`, but that value is client supplied
 * and therefore untrusted — without this guard any connected socket could emit
 * `clear-board` for a room it never joined. The guard compares the payload's
 * room against `socket.data.roomId`, which is only ever written by the gateway
 * after a successful `join-room`.
 */
@Injectable()
export class WsInRoomGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'ws') return true;

    const client = context.switchToWs().getClient<Socket>();
    const data = client.data as SocketData | undefined;

    if (!data?.userId || !data.roomId) {
      throw new WsException({
        code: 'NOT_IN_ROOM',
        message: 'You must join a room before sending board events',
      });
    }

    const payload = context.switchToWs().getData<{ roomId?: string } | undefined>();
    if (payload?.roomId && payload.roomId !== data.roomId) {
      throw new WsException({
        code: 'ROOM_MISMATCH',
        message: 'You are not a participant of the requested room',
      });
    }

    return true;
  }
}
