/** Cross-cutting constants. Values that are tunable live in configuration. */

/** Header carrying (or receiving) the per-request correlation id. */
export const REQUEST_ID_HEADER = 'x-request-id';

/** Header/handshake key used to pass an anonymous identity token. */
export const AUTH_HEADER = 'authorization';

/** Socket.IO namespace hosting the board. */
export const BOARD_NAMESPACE = '/board';

/** Alphabet for room codes: uppercase + digits, minus visually ambiguous glyphs. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** How many times to retry on a room-code unique-constraint collision. */
export const ROOM_CODE_MAX_ATTEMPTS = 8;

/** Presence palette assigned round-robin to anonymous users. */
export const PRESENCE_COLORS = [
  '#4F46E5',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#8B5CF6',
  '#14B8A6',
  '#F97316',
  '#6366F1',
] as const;

/** Redo history depth held per participant. */
export const MAX_REDO_STACK_SIZE = 100;

/** Socket.IO engine heartbeat. Must be < any proxy idle timeout. */
export const SOCKET_PING_INTERVAL_MS = 20_000;
export const SOCKET_PING_TIMEOUT_MS = 25_000;

/** Upper bound on a single WebSocket frame (1 MB) — a stroke is a few KB. */
export const SOCKET_MAX_HTTP_BUFFER_SIZE = 1_000_000;

/** How long the server keeps a half-finished stroke before discarding it. */
export const ACTIVE_STROKE_TTL_MS = 60_000;

/** REST request timeout guard. */
export const REQUEST_TIMEOUT_MS = 15_000;
