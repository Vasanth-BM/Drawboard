import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';

import type { AppConfigService } from './config/app-config.service';
import {
  ClearBoardDto,
  CursorUpdateDto,
  EraseDto,
  HeartbeatDto,
  LeaveRoomWsDto,
  RedoDto,
  SyncRequestDto,
  UndoDto,
} from './modules/drawing/dto/board-action.dto';
import { DrawEndDto, DrawMoveDto, DrawStartDto } from './modules/drawing/dto/draw.dto';
import { PointDto } from './modules/drawing/dto/point.dto';
import { BoardDeltaEntity, BoardStateEntity } from './modules/drawing/entities/board-state.entity';
import { StrokeEntity } from './modules/drawing/entities/stroke.entity';
import { ParticipantEntity } from './modules/room/entities/participant.entity';
import { RoomEntity } from './modules/room/entities/room.entity';
import { JoinRoomWsDto } from './modules/socket/dto/join-room.ws.dto';
import { UserEntity } from './modules/users/entities/user.entity';

/**
 * WebSocket documentation.
 *
 * OpenAPI has no concept of a socket event, but leaving the realtime protocol
 * undocumented would leave the *majority* of this API undescribed — the REST
 * surface only bootstraps a session. So the event catalogue is rendered into
 * the API description, and every socket DTO is registered as an extra model so
 * its schema is generated and linkable in the same document.
 */
const WEBSOCKET_DOCS = `
## WebSocket API

Namespace: **\`/board\`** — e.g. \`io('http://localhost:4000/board')\`

Authentication is optional. When a token from \`POST /auth/anonymous\` is passed
as \`auth.token\` in the handshake, the server uses the identity it proves and
ignores any \`userId\` sent in \`join-room\`.

\`\`\`ts
const socket = io(\`\${SOCKET_URL}/board\`, {
  transports: ['websocket', 'polling'],
  auth: { token: accessToken },
});
\`\`\`

### Client → Server

| Event | Payload schema | Notes |
| --- | --- | --- |
| \`join-room\` | \`JoinRoomWsDto\` | Joins by room **code**. Replies with \`room-state\` then \`drawing-state\`. |
| \`leave-room\` | \`LeaveRoomWsDto\` | Explicit departure; disconnecting does this implicitly. |
| \`draw-start\` | \`DrawStartDto\` | Begins a stroke. Relayed with no database round trip. |
| \`draw-move\` | \`DrawMoveDto\` | Batched points; the client flushes on animation frames. |
| \`draw-end\` | \`DrawEndDto\` | Commits the stroke with its full, authoritative geometry. |
| \`erase\` | \`EraseDto\` | Object eraser — removes whole strokes by id. |
| \`undo\` | \`UndoDto\` | Undoes the caller's most recent stroke only. |
| \`redo\` | \`RedoDto\` | Restores the caller's most recently undone stroke. |
| \`clear-board\` | \`ClearBoardDto\` | Removes every visible stroke in the room. |
| \`cursor-update\` | \`CursorUpdateDto\` | Live pointer position, throttled client-side. |
| \`sync-request\` | \`SyncRequestDto\` | Catch-up delta after a reconnect or a missed event. |
| \`heartbeat\` | \`HeartbeatDto\` | Application-level RTT probe; answered with \`connection-status\`. |

### Server → Client

| Event | Payload | Notes |
| --- | --- | --- |
| \`room-state\` | \`{ room, participants, you }\` | Sent once on join. **Persist \`you.id\`** — it is the identity that owns your undo history. |
| \`drawing-state\` | \`{ roomId, strokes, sequence, snapshotId, fromSnapshot }\` | Full board replay: latest snapshot plus everything since. |
| \`sync-response\` | \`{ roomId, strokes, sequence, removedStrokeIds }\` | Answer to \`sync-request\`. |
| \`user-joined\` | \`{ roomId, participant, activeParticipantCount }\` | Someone else joined. |
| \`user-left\` | \`{ roomId, userId, participantId, activeParticipantCount }\` | Someone else left or disconnected. |
| \`draw-start\` | \`{ strokeId, roomId, userId, tool, color, brushSize, opacity, point }\` | A peer started drawing. |
| \`draw-move\` | \`{ strokeId, roomId, userId, points }\` | A peer's stroke continues. |
| \`draw-end\` | \`{ strokeId, roomId, userId, sequence, createdAt }\` | Stroke committed. Carries **no points** — peers already have the geometry; the author uses \`sequence\` as their sync cursor. |
| \`erase\` | \`{ roomId, userId, strokeIds }\` | Strokes removed. Also used to cancel a stroke abandoned by a disconnect. |
| \`undo\` | \`{ roomId, userId, strokeId }\` | Remove this stroke from the canvas. |
| \`redo\` | \`{ roomId, userId, stroke }\` | Re-add this stroke (full geometry — peers may have discarded it). |
| \`clear-board\` | \`{ roomId, userId, clearedStrokeIds }\` | Board cleared. |
| \`cursor-update\` | \`{ roomId, userId, displayName, color, x, y, visible }\` | Peer cursor moved. |
| \`connection-status\` | \`{ status, socketId, serverTime, sentAt?, roomId? }\` | \`connected\` → \`authenticated\` after joining; also answers \`heartbeat\`. |
| \`room-closed\` | \`{ roomId, reason }\` | The room expired or was deleted. Stop emitting. |
| \`exception\` | \`{ event, statusCode, message, details, timestamp }\` | A handler failed. **The connection stays open.** |

### Coordinates

All point and cursor coordinates are in **board (world) space** and are
independent of zoom and pan, so clients at different zoom levels stay
consistent. Convert with the canvas viewport transform before emitting.

### Synchronisation model

Only drawing *events* are synchronised — never images. A stroke is persisted as
tool + style + geometry, so any client can re-render the board at any
resolution, and a late joiner replays history instead of downloading a bitmap.
`;

/** Registered so socket payload schemas are emitted even though no REST route uses them. */
const WEBSOCKET_MODELS = [
  JoinRoomWsDto,
  LeaveRoomWsDto,
  DrawStartDto,
  DrawMoveDto,
  DrawEndDto,
  EraseDto,
  UndoDto,
  RedoDto,
  ClearBoardDto,
  CursorUpdateDto,
  SyncRequestDto,
  HeartbeatDto,
  PointDto,
  StrokeEntity,
  BoardStateEntity,
  BoardDeltaEntity,
  RoomEntity,
  ParticipantEntity,
  UserEntity,
];

export const buildSwaggerDocument = (
  app: INestApplication,
  config: AppConfigService,
): OpenAPIObject => {
  const builder = new DocumentBuilder()
    .setTitle('DrawBoard API')
    .setDescription(
      [
        'Real-time collaborative drawing board — REST for lifecycle, WebSocket for the canvas.',
        '',
        '### Response envelope',
        'Every successful REST response is wrapped: `{ "success": true, "data": <payload>, "timestamp": "…" }`.',
        'Errors use the mirrored shape with `success: false` and a stable machine-readable `code`.',
        '`/health*` is exempt so orchestrators receive the standard Terminus body.',
        '',
        WEBSOCKET_DOCS,
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Identity token from `POST /auth/anonymous`.',
      },
      'bearer',
    )
    .addTag('auth', 'Anonymous identity tokens')
    .addTag('rooms', 'Room lifecycle and membership')
    .addTag('drawing', 'Board contents, deltas and snapshots')
    .addTag('users', 'User profiles')
    .addTag('health', 'Liveness, readiness and metrics')
    .addServer(`http://localhost:${config.app.port}`, 'Local development');

  return SwaggerModule.createDocument(app, builder.build(), {
    extraModels: WEBSOCKET_MODELS,
    operationIdFactory: (_controllerKey: string, methodKey: string) => methodKey,
  });
};
