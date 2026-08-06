import { Injectable, OnModuleDestroy } from '@nestjs/common';

/** How often a participant's cursor position is written to the database. */
const CURSOR_PERSIST_INTERVAL_MS = 3_000;

export interface GatewayMetrics {
  connections: number;
  peakConnections: number;
  roomsWithPresence: number;
  totalConnectionsAccepted: number;
  totalDisconnects: number;
}

/**
 * Connection bookkeeping and cursor write-throttling.
 *
 * Cursors move at pointer frequency (~60 Hz per user). Broadcasting all of that
 * is fine — it is one in-memory fan-out — but persisting all of it would mean
 * thousands of writes per second per room for data nobody reads except on
 * rejoin. So cursors are broadcast live and persisted at most every few
 * seconds, which is the right trade for a "where was everyone" hint.
 */
@Injectable()
export class PresenceService implements OnModuleDestroy {
  private connections = 0;
  private peakConnections = 0;
  private totalAccepted = 0;
  private totalDisconnects = 0;

  private readonly roomMembers = new Map<string, Set<string>>();
  private readonly lastCursorPersistAt = new Map<string, number>();

  registerConnection(): void {
    this.connections += 1;
    this.totalAccepted += 1;
    if (this.connections > this.peakConnections) this.peakConnections = this.connections;
  }

  registerDisconnect(): void {
    this.connections = Math.max(0, this.connections - 1);
    this.totalDisconnects += 1;
  }

  addToRoom(roomId: string, socketId: string): number {
    const members = this.roomMembers.get(roomId) ?? new Set<string>();
    members.add(socketId);
    this.roomMembers.set(roomId, members);
    return members.size;
  }

  removeFromRoom(roomId: string, socketId: string): number {
    const members = this.roomMembers.get(roomId);
    if (!members) return 0;

    members.delete(socketId);
    if (members.size === 0) {
      this.roomMembers.delete(roomId);
      return 0;
    }
    return members.size;
  }

  localRoomSize(roomId: string): number {
    return this.roomMembers.get(roomId)?.size ?? 0;
  }

  /**
   * True when this participant's cursor is due to be written to the database.
   *
   * Deliberately a "leading edge" throttle: the first movement after a pause is
   * persisted immediately, so a user who moves once and stops is still recorded.
   */
  shouldPersistCursor(roomId: string, userId: string): boolean {
    const key = `${roomId}:${userId}`;
    const now = Date.now();
    const last = this.lastCursorPersistAt.get(key) ?? 0;

    if (now - last < CURSOR_PERSIST_INTERVAL_MS) return false;

    this.lastCursorPersistAt.set(key, now);
    return true;
  }

  forgetCursor(roomId: string, userId: string): void {
    this.lastCursorPersistAt.delete(`${roomId}:${userId}`);
  }

  getMetrics(): GatewayMetrics {
    return {
      connections: this.connections,
      peakConnections: this.peakConnections,
      roomsWithPresence: this.roomMembers.size,
      totalConnectionsAccepted: this.totalAccepted,
      totalDisconnects: this.totalDisconnects,
    };
  }

  onModuleDestroy(): void {
    this.roomMembers.clear();
    this.lastCursorPersistAt.clear();
  }
}
