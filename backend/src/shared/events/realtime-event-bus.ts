import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { filter, map, Subject, type Observable } from 'rxjs';

/**
 * Events raised by domain services that the realtime layer must forward to
 * connected browsers.
 */
export interface RealtimeEventMap {
  'room.closed': { roomId: string; reason: 'expired' | 'deleted' };
  'room.snapshot.created': { roomId: string; snapshotId: string; sequence: number };
}

export type RealtimeEventName = keyof RealtimeEventMap;

interface Envelope<K extends RealtimeEventName = RealtimeEventName> {
  name: K;
  payload: RealtimeEventMap[K];
}

/**
 * In-process publish/subscribe bus.
 *
 * Exists to break a dependency cycle: the cleanup scheduler (room module) has
 * to tell connected sockets that their board is gone, while the gateway
 * (socket module) already depends on the room module for its business logic.
 * Injecting the gateway into the scheduler would close that loop. A bus lets
 * the domain announce *what happened* and leaves the transport to decide what
 * to do about it — the domain never learns that WebSockets exist.
 *
 * Scope note: this is deliberately in-process. Fan-out across nodes is handled
 * one layer down by the Socket.IO Redis adapter, which already replicates every
 * room broadcast to the rest of the cluster.
 */
@Injectable()
export class RealtimeEventBus implements OnModuleDestroy {
  private readonly subject = new Subject<Envelope>();

  emit<K extends RealtimeEventName>(name: K, payload: RealtimeEventMap[K]): void {
    this.subject.next({ name, payload } as Envelope);
  }

  on<K extends RealtimeEventName>(name: K): Observable<RealtimeEventMap[K]> {
    return this.subject.asObservable().pipe(
      filter((envelope): envelope is Envelope<K> => envelope.name === name),
      map((envelope) => envelope.payload),
    );
  }

  onModuleDestroy(): void {
    this.subject.complete();
  }
}
