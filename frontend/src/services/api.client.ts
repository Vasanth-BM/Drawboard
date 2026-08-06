import type { PublicParticipant, PublicRoom, PublicUser } from '@/types/contract';
import { env } from './env';

/** Success envelope produced by the API's `TransformInterceptor`. */
interface ApiEnvelope<T> {
  success: true;
  data: T;
  timestamp: string;
}

/** Error envelope produced by the API's `AllExceptionsFilter`. */
interface ApiErrorBody {
  success: false;
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

/**
 * A failed API call, carrying the server's machine-readable code.
 *
 * The UI branches on `code` (`ROOM_NOT_FOUND`, `ROOM_FULL`, …) rather than on
 * message text, so copy changes on the server can never break client logic.
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isNotFound(): boolean {
    return this.statusCode === 404;
  }

  get isRoomFull(): boolean {
    return this.code === 'ROOM_FULL';
  }

  get isPasswordRequired(): boolean {
    return this.code === 'ROOM_PASSWORD_INVALID';
  }
}

export interface JoinRoomResponse {
  room: PublicRoom;
  participant: PublicParticipant;
  participants: PublicParticipant[];
  you: PublicUser;
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: PublicUser;
}

/** Request timeout — a hung fetch must not leave the UI spinning forever. */
const REQUEST_TIMEOUT_MS = 12_000;

class ApiClient {
  private accessToken: string | null = null;

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${env.apiUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
          ...init.headers,
        },
      });

      const text = await response.text();
      const body: unknown = text ? JSON.parse(text) : null;

      if (!response.ok) {
        const error = body as ApiErrorBody | null;
        throw new ApiError(
          error?.code ?? 'UNKNOWN_ERROR',
          error?.message ?? `Request failed with status ${response.status}`,
          response.status,
          error?.details,
          error?.requestId,
        );
      }

      return (body as ApiEnvelope<T>).data;
    } catch (error) {
      if (error instanceof ApiError) throw error;

      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ApiError('REQUEST_TIMEOUT', 'The server took too long to respond', 408);
      }

      throw new ApiError(
        'NETWORK_ERROR',
        'Could not reach the server. Check your connection and try again.',
        0,
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------

  authenticateAnonymous(input: {
    userId?: string;
    displayName?: string;
    color?: string;
  }): Promise<AuthResponse> {
    return this.request<AuthResponse>('/auth/anonymous', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  // -------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------

  createRoom(input: {
    name: string;
    ownerId?: string;
    ownerDisplayName?: string;
    password?: string;
    visibility?: 'PUBLIC' | 'PRIVATE';
  }): Promise<PublicRoom> {
    return this.request<PublicRoom>('/rooms', { method: 'POST', body: JSON.stringify(input) });
  }

  getRoom(identifier: string): Promise<PublicRoom> {
    return this.request<PublicRoom>(`/rooms/${encodeURIComponent(identifier)}`);
  }

  listPublicRooms(take = 12): Promise<PublicRoom[]> {
    return this.request<PublicRoom[]>(`/rooms?take=${take}`);
  }

  joinRoom(
    identifier: string,
    input: { userId?: string; displayName?: string; color?: string; password?: string },
  ): Promise<JoinRoomResponse> {
    return this.request<JoinRoomResponse>(`/rooms/${encodeURIComponent(identifier)}/join`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  leaveRoom(identifier: string, userId: string): Promise<{ roomId: string; left: boolean }> {
    return this.request(`/rooms/${encodeURIComponent(identifier)}/leave`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  }

  deleteRoom(identifier: string, userId?: string): Promise<{ id: string; deleted: boolean }> {
    const query = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return this.request(`/rooms/${encodeURIComponent(identifier)}${query}`, { method: 'DELETE' });
  }
}

export const apiClient = new ApiClient();
