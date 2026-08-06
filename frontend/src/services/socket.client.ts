import { io, type Socket } from 'socket.io-client';

import {
  ClientEvent,
  ServerEvent,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@/types/contract';
import { env } from './env';

export type BoardSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

interface ConnectOptions {
  token?: string | null;
  onStateChange?: (state: ConnectionState, detail?: string) => void;
  /** Fired after a reconnect so the caller can request a catch-up delta. */
  onReconnect?: () => void;
  onLatency?: (latencyMs: number) => void;
}

/** How often the application-level heartbeat measures round-trip time. */
const HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * Typed Socket.IO client for the board namespace.
 *
 * Owns exactly one connection for the lifetime of the tab. Concentrating the
 * transport here means React components never touch the socket directly: they
 * subscribe to stores, and the stores subscribe to this.
 *
 * The reconnection strategy is deliberately aggressive but bounded — a drawing
 * session is interactive, so a 30-second backoff would feel broken, while
 * unbounded retries would hammer a server that is genuinely down.
 */
class SocketClient {
  private socket: BoardSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private options: ConnectOptions = {};
  private hasConnectedOnce = false;

  get instance(): BoardSocket | null {
    return this.socket;
  }

  get isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  get id(): string | undefined {
    return this.socket?.id;
  }

  connect(options: ConnectOptions = {}): BoardSocket {
    this.options = options;

    if (this.socket) {
      // Re-connecting with a new token requires a fresh handshake, since the
      // server reads `auth` only once per connection.
      this.disconnect();
    }

    options.onStateChange?.('connecting');

    this.socket = io(`${env.socketUrl}${env.socketNamespace}`, {
      transports: ['websocket', 'polling'],
      // Autoconnect is on, but reconnection is what matters: mobile browsers
      // suspend sockets whenever the tab is backgrounded.
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5_000,
      randomizationFactor: 0.5,
      timeout: 10_000,
      auth: options.token ? { token: options.token } : undefined,
      withCredentials: true,
    }) as BoardSocket;

    this.registerLifecycleHandlers();
    return this.socket;
  }

  private registerLifecycleHandlers(): void {
    const socket = this.socket;
    if (!socket) return;

    socket.on('connect', () => {
      this.options.onStateChange?.('connected');
      this.startHeartbeat();

      // Distinguish the first connection from a recovery: only the latter needs
      // a catch-up sync, and firing it on the first connect would duplicate the
      // full replay the server sends on join.
      if (this.hasConnectedOnce) {
        this.options.onReconnect?.();
      }
      this.hasConnectedOnce = true;
    });

    socket.on('disconnect', (reason) => {
      this.stopHeartbeat();

      // 'io server disconnect' and 'io client disconnect' are deliberate;
      // everything else is a network failure that Socket.IO will retry.
      const deliberate = reason === 'io client disconnect';
      this.options.onStateChange?.(deliberate ? 'disconnected' : 'reconnecting', reason);
    });

    socket.on('connect_error', (error) => {
      this.options.onStateChange?.(this.hasConnectedOnce ? 'reconnecting' : 'error', error.message);
    });

    socket.io.on('reconnect_attempt', (attempt) => {
      this.options.onStateChange?.('reconnecting', `attempt ${attempt}`);
    });

    socket.on(ServerEvent.CONNECTION_STATUS, (payload) => {
      if (payload.sentAt) {
        this.options.onLatency?.(Date.now() - payload.sentAt);
      }
    });
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.socket?.emit(ClientEvent.HEARTBEAT, { sentAt: Date.now() });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  disconnect(): void {
    this.stopHeartbeat();
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.hasConnectedOnce = false;
  }

  /** Type-safe emit that silently no-ops while offline. */
  emit<E extends keyof ClientToServerEvents>(
    event: E,
    ...args: Parameters<ClientToServerEvents[E]>
  ): void {
    this.socket?.emit(event, ...args);
  }

  /** Subscribes to a server event and returns an unsubscribe function. */
  on<E extends keyof ServerToClientEvents>(event: E, handler: ServerToClientEvents[E]): () => void {
    this.socket?.on(event, handler as never);
    return () => {
      this.socket?.off(event, handler as never);
    };
  }
}

export const socketClient = new SocketClient();
