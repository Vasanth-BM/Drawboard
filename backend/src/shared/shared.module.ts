import { Global, Module } from '@nestjs/common';

import { RealtimeEventBus } from './events/realtime-event-bus';

/**
 * Cross-cutting providers with no feature ownership.
 *
 * Global so that any module can publish or observe realtime domain events
 * without importing (and therefore coupling itself to) another feature module.
 */
@Global()
@Module({
  providers: [RealtimeEventBus],
  exports: [RealtimeEventBus],
})
export class SharedModule {}
