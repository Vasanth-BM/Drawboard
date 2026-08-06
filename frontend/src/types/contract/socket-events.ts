/**
 * AUTO-GENERATED — DO NOT EDIT.
 *
 * Mirrored from backend/src/shared/types by scripts/sync-contract.mjs.
 * Change the backend copy and re-run `npm run sync:contract` from the repo root.
 */

import type { PublicParticipant, PublicRoom, PublicUser } from './room.types';
import type {
  SerializedStroke,
  StrokePointData,
  StrokeStyle,
  StrokeStyleInput,
} from './drawing.types';

/**
 * The realtime contract.
 *
 * Both the NestJS gateway and the browser client import these constants and
 * interfaces, so an event rename is a compile error on both sides rather than a
 * silently dropped message. Keep this file free of framework imports.
 */

// ---------------------------------------------------------------------------
// Event names
// ---------------------------------------------------------------------------

/** Events the browser sends to the server. */
export const ClientEvent = {
  JOIN_ROOM: 'join-room',
  LEAVE_ROOM: 'leave-room',
  DRAW_START: 'draw-start',
  DRAW_MOVE: 'draw-move',
  DRAW_END: 'draw-end',
  ERASE: 'erase',
  UNDO: 'undo',
  REDO: 'redo',
  CLEAR_BOARD: 'clear-board',
  CURSOR_UPDATE: 'cursor-update',
  SYNC_REQUEST: 'sync-request',
  HEARTBEAT: 'heartbeat',
} as const;

/** Events the server sends to the browser. */
export const ServerEvent = {
  ROOM_STATE: 'room-state',
  DRAWING_STATE: 'drawing-state',
  SYNC_RESPONSE: 'sync-response',
  USER_JOINED: 'user-joined',
  USER_LEFT: 'user-left',
  DRAW_START: 'draw-start',
  DRAW_MOVE: 'draw-move',
  DRAW_END: 'draw-end',
  ERASE: 'erase',
  UNDO: 'undo',
  REDO: 'redo',
  CLEAR_BOARD: 'clear-board',
  CURSOR_UPDATE: 'cursor-update',
  CONNECTION_STATUS: 'connection-status',
  ROOM_CLOSED: 'room-closed',
  EXCEPTION: 'exception',
} as const;

export type ClientEventName = (typeof ClientEvent)[keyof typeof ClientEvent];
export type ServerEventName = (typeof ServerEvent)[keyof typeof ServerEvent];

// ---------------------------------------------------------------------------
// Client -> Server payloads
// ---------------------------------------------------------------------------

export interface JoinRoomPayload {
  roomCode: string;
  displayName?: string;
  /** Returning identity (persisted in localStorage) so reconnects keep history. */
  userId?: string;
  color?: string;
  password?: string;
}

export interface LeaveRoomPayload {
  roomId: string;
}

export interface DrawStartPayload extends StrokeStyleInput {
  /** Client generated UUID — enables optimistic rendering with no round trip. */
  strokeId: string;
  roomId: string;
  point: StrokePointData;
}

export interface DrawMovePayload {
  strokeId: string;
  roomId: string;
  /** Batched points accumulated since the previous emit. */
  points: StrokePointData[];
}

export interface DrawEndPayload extends StrokeStyleInput {
  strokeId: string;
  roomId: string;
  /** Full, authoritative geometry for the stroke. Persisted server-side. */
  points: StrokePointData[];
}

export interface ErasePayload {
  roomId: string;
  /** Whole strokes to remove (object eraser). */
  strokeIds: string[];
}

export interface UndoPayload {
  roomId: string;
}

export interface RedoPayload {
  roomId: string;
}

export interface ClearBoardPayload {
  roomId: string;
}

export interface CursorUpdatePayload {
  roomId: string;
  x: number;
  y: number;
  /** `false` when the pointer leaves the canvas. */
  visible?: boolean;
}

export interface SyncRequestPayload {
  roomId: string;
  /** Return every stroke with `sequence > sinceSequence`. */
  sinceSequence: number;
}

export interface HeartbeatPayload {
  /** Client clock at send time — echoed back so the client can compute RTT. */
  sentAt: number;
}

// ---------------------------------------------------------------------------
// Server -> Client payloads
// ---------------------------------------------------------------------------

export interface RoomStatePayload {
  room: PublicRoom;
  participants: PublicParticipant[];
  you: PublicUser;
}

export interface DrawingStatePayload {
  roomId: string;
  strokes: SerializedStroke[];
  /** Highest sequence contained in `strokes`. */
  sequence: number;
  /** Snapshot the replay was seeded from, when one existed. */
  snapshotId: string | null;
  /** Whether the payload was assembled from a snapshot + delta. */
  fromSnapshot: boolean;
}

export interface SyncResponsePayload {
  roomId: string;
  strokes: SerializedStroke[];
  sequence: number;
  /** Ids of strokes removed since `sinceSequence` (undone / erased / cleared). */
  removedStrokeIds: string[];
}

export interface UserJoinedPayload {
  roomId: string;
  participant: PublicParticipant;
  activeParticipantCount: number;
}

export interface UserLeftPayload {
  roomId: string;
  userId: string;
  participantId: string;
  activeParticipantCount: number;
}

export interface DrawStartBroadcast extends StrokeStyle {
  strokeId: string;
  roomId: string;
  userId: string;
  point: StrokePointData;
}

export interface DrawMoveBroadcast {
  strokeId: string;
  roomId: string;
  userId: string;
  points: StrokePointData[];
}

export interface DrawEndBroadcast {
  strokeId: string;
  roomId: string;
  userId: string;
  sequence: number;
  createdAt: string;
}

export interface EraseBroadcast {
  roomId: string;
  userId: string;
  strokeIds: string[];
}

export interface UndoBroadcast {
  roomId: string;
  userId: string;
  strokeId: string;
}

export interface RedoBroadcast {
  roomId: string;
  userId: string;
  stroke: SerializedStroke;
}

export interface ClearBoardBroadcast {
  roomId: string;
  userId: string;
  clearedStrokeIds: string[];
}

export interface CursorUpdateBroadcast {
  roomId: string;
  userId: string;
  displayName: string;
  color: string;
  x: number;
  y: number;
  visible: boolean;
}

export type ConnectionStatus = 'connected' | 'authenticated' | 'degraded';

export interface ConnectionStatusPayload {
  status: ConnectionStatus;
  socketId: string;
  serverTime: number;
  /** Echo of `HeartbeatPayload.sentAt`, present only for heartbeat replies. */
  sentAt?: number;
  roomId?: string;
}

export interface RoomClosedPayload {
  roomId: string;
  reason: 'expired' | 'deleted';
}

export interface SocketExceptionPayload {
  event: string;
  statusCode: number;
  /** Stable machine-readable code, e.g. `NOTHING_TO_UNDO`. Branch on this. */
  code: string;
  message: string;
  details?: unknown;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// Typed emitter maps (used by socket.io generics on both ends)
// ---------------------------------------------------------------------------

export interface ServerToClientEvents {
  [ServerEvent.ROOM_STATE]: (payload: RoomStatePayload) => void;
  [ServerEvent.DRAWING_STATE]: (payload: DrawingStatePayload) => void;
  [ServerEvent.SYNC_RESPONSE]: (payload: SyncResponsePayload) => void;
  [ServerEvent.USER_JOINED]: (payload: UserJoinedPayload) => void;
  [ServerEvent.USER_LEFT]: (payload: UserLeftPayload) => void;
  [ServerEvent.DRAW_START]: (payload: DrawStartBroadcast) => void;
  [ServerEvent.DRAW_MOVE]: (payload: DrawMoveBroadcast) => void;
  [ServerEvent.DRAW_END]: (payload: DrawEndBroadcast) => void;
  [ServerEvent.ERASE]: (payload: EraseBroadcast) => void;
  [ServerEvent.UNDO]: (payload: UndoBroadcast) => void;
  [ServerEvent.REDO]: (payload: RedoBroadcast) => void;
  [ServerEvent.CLEAR_BOARD]: (payload: ClearBoardBroadcast) => void;
  [ServerEvent.CURSOR_UPDATE]: (payload: CursorUpdateBroadcast) => void;
  [ServerEvent.CONNECTION_STATUS]: (payload: ConnectionStatusPayload) => void;
  [ServerEvent.ROOM_CLOSED]: (payload: RoomClosedPayload) => void;
  [ServerEvent.EXCEPTION]: (payload: SocketExceptionPayload) => void;
}

export interface ClientToServerEvents {
  [ClientEvent.JOIN_ROOM]: (payload: JoinRoomPayload) => void;
  [ClientEvent.LEAVE_ROOM]: (payload: LeaveRoomPayload) => void;
  [ClientEvent.DRAW_START]: (payload: DrawStartPayload) => void;
  [ClientEvent.DRAW_MOVE]: (payload: DrawMovePayload) => void;
  [ClientEvent.DRAW_END]: (payload: DrawEndPayload) => void;
  [ClientEvent.ERASE]: (payload: ErasePayload) => void;
  [ClientEvent.UNDO]: (payload: UndoPayload) => void;
  [ClientEvent.REDO]: (payload: RedoPayload) => void;
  [ClientEvent.CLEAR_BOARD]: (payload: ClearBoardPayload) => void;
  [ClientEvent.CURSOR_UPDATE]: (payload: CursorUpdatePayload) => void;
  [ClientEvent.SYNC_REQUEST]: (payload: SyncRequestPayload) => void;
  [ClientEvent.HEARTBEAT]: (payload: HeartbeatPayload) => void;
}

/** Per-connection state the gateway attaches to `socket.data`. */
export interface SocketData {
  userId: string;
  displayName: string;
  color: string;
  roomId: string | null;
  roomCode: string | null;
  participantId: string | null;
  connectedAt: number;
  /**
   * User id proven by a signed handshake token, when one was supplied.
   * Takes precedence over any `userId` a client asserts in `join-room`.
   */
  authUserId: string | null;
}
