import { Module } from '@nestjs/common';

import { WsExceptionFilter } from '../../common/filters/ws-exception.filter';
import { WsInRoomGuard } from '../../common/guards/ws-in-room.guard';
import { WsThrottlerGuard } from '../../common/guards/ws-throttler.guard';
import { DrawingModule } from '../drawing/drawing.module';
import { RoomModule } from '../room/room.module';
import { UsersModule } from '../users/users.module';
import { BoardGateway } from './board.gateway';
import { ActiveStrokeRegistry } from './services/active-stroke.registry';
import { PresenceService } from './services/presence.service';

/**
 * Realtime transport layer.
 *
 * Owns only transport concerns — the gateway, its guards and filters, and the
 * in-memory presence/stroke bookkeeping that is meaningless outside a live
 * connection. All behaviour it exposes comes from the domain modules it imports.
 *
 * The guards and filter are registered here as providers (rather than relying
 * on the `@UseGuards`/`@UseFilters` decorators alone) so Nest can resolve their
 * own constructor dependencies through DI.
 */
@Module({
  imports: [RoomModule, DrawingModule, UsersModule],
  providers: [
    BoardGateway,
    PresenceService,
    ActiveStrokeRegistry,
    WsThrottlerGuard,
    WsInRoomGuard,
    WsExceptionFilter,
  ],
  exports: [PresenceService, ActiveStrokeRegistry],
})
export class SocketModule {}
