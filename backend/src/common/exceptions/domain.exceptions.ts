import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Domain errors.
 *
 * Services throw these instead of raw `HttpException`s so that business rules
 * stay expressed in domain language, and so the same error can be translated to
 * an HTTP response *or* a WebSocket `exception` frame without duplication.
 * Every error carries a stable machine-readable `code` the client can branch on
 * (a UI should never parse a human-readable message).
 */
export class DomainException extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }
}

export class RoomNotFoundException extends DomainException {
  constructor(identifier: string) {
    super('ROOM_NOT_FOUND', `Room "${identifier}" does not exist or has expired`, HttpStatus.NOT_FOUND, {
      identifier,
    });
  }
}

export class RoomFullException extends DomainException {
  constructor(roomCode: string, maxParticipants: number) {
    super('ROOM_FULL', `Room "${roomCode}" has reached its participant limit`, HttpStatus.CONFLICT, {
      roomCode,
      maxParticipants,
    });
  }
}

export class RoomCodeGenerationException extends DomainException {
  constructor(attempts: number) {
    super(
      'ROOM_CODE_EXHAUSTED',
      'Could not allocate a unique room code, please retry',
      HttpStatus.SERVICE_UNAVAILABLE,
      { attempts },
    );
  }
}

export class InvalidRoomPasswordException extends DomainException {
  constructor() {
    super('ROOM_PASSWORD_INVALID', 'Incorrect room password', HttpStatus.UNAUTHORIZED);
  }
}

export class NotRoomParticipantException extends DomainException {
  constructor(roomId: string) {
    super('NOT_A_PARTICIPANT', 'You have not joined this room', HttpStatus.FORBIDDEN, { roomId });
  }
}

export class InsufficientRoomRoleException extends DomainException {
  constructor(required: string) {
    super('INSUFFICIENT_ROLE', `This action requires the "${required}" role`, HttpStatus.FORBIDDEN, {
      required,
    });
  }
}

export class StrokeLimitExceededException extends DomainException {
  constructor(limit: number) {
    super(
      'STROKE_LIMIT_EXCEEDED',
      `This board has reached its limit of ${limit} strokes`,
      HttpStatus.PAYLOAD_TOO_LARGE,
      { limit },
    );
  }
}

export class NothingToUndoException extends DomainException {
  constructor() {
    super('NOTHING_TO_UNDO', 'There is nothing left to undo', HttpStatus.CONFLICT);
  }
}

export class NothingToRedoException extends DomainException {
  constructor() {
    super('NOTHING_TO_REDO', 'There is nothing left to redo', HttpStatus.CONFLICT);
  }
}

export class UserNotFoundException extends DomainException {
  constructor(userId: string) {
    super('USER_NOT_FOUND', `User "${userId}" does not exist`, HttpStatus.NOT_FOUND, { userId });
  }
}
