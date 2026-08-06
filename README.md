# DrawBoard

A production-grade, real-time collaborative drawing board — share a six-character
code and sketch together in the browser.

Built with **Next.js 15 · React 19 · Fabric.js · Zustand** on the client and
**NestJS 11 · Socket.IO · Prisma · PostgreSQL · Redis** on the server.

> **The core design rule:** only *vector drawing events* cross the wire — never
> images. A stroke is a tool, a style and an ordered list of points, so it is
> resolution-independent, a few kilobytes on the wire, and replayable by any
> client at any zoom level.

---

## Table of contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [Folder structure](#folder-structure)
4. [Quick start](#quick-start)
5. [Environment variables](#environment-variables)
6. [Database schema](#database-schema)
7. [REST API](#rest-api)
8. [WebSocket API](#websocket-api)
9. [Development](#development)
10. [Testing](#testing)
11. [Production deployment](#production-deployment)
12. [Troubleshooting](#troubleshooting)

For the *why* behind each design decision — the synchronisation model, the
undo/redo algorithm, the rendering pipeline — see **[DOCUMENTATION.md](./DOCUMENTATION.md)**.

For hosting (Vercel + a persistent backend host), see **[DEPLOYMENT.md](./DEPLOYMENT.md)**.

---

## Features

| | |
|---|---|
| **Real-time drawing** | Strokes stream to every participant at network latency, not database latency |
| **Live presence** | Cursors with names and colours, join/leave notifications, participant list |
| **Per-user undo/redo** | You can only undo *your own* strokes — never someone else's work |
| **Durable boards** | Everything is persisted; refresh, reconnect or come back tomorrow |
| **Snapshots** | Boards compact automatically so a late joiner replays one row, not ten thousand |
| **Auto-cleanup** | Inactive rooms are reaped on a schedule, transactionally |
| **Tools** | Pencil, highlighter, pixel eraser, object eraser (⌥/Alt), colour, brush size |
| **Viewport** | Zoom and pan by wheel, trackpad, pinch, space-drag or middle-drag |
| **Input** | Mouse, trackpad, stylus (pressure-aware) and touch |
| **Responsive** | Sidebar + tool rail on desktop; full-bleed canvas + bottom bar on mobile |
| **Horizontal scaling** | Optional Redis adapter fans broadcasts out across replicas |
| **Observability** | Winston structured logs, request correlation ids, latency metrics, health probes |
| **API docs** | Swagger UI covering every REST endpoint *and* every socket event |

---

## Architecture

```
┌───────────────────────────────────────────────────────────────────────────┐
│                              Browser (Next.js)                            │
│                                                                           │
│   React components ──subscribe──▶ Zustand stores (socket/room/canvas/     │
│         │                          toolbar/user)                          │
│         │                                ▲                                │
│         │ imperative                     │ state updates                  │
│         ▼                                │                                │
│   CanvasEngine (Fabric.js)  ◀──────  useBoardSession hook                 │
│     · committed strokes → fabric.Path                                     │
│     · in-flight strokes → contextTop overlay                              │
│     · one rAF render loop                                                 │
│                                          │                                │
└──────────────────────────────────────────┼────────────────────────────────┘
                                           │
                    REST /api/v1           │  WebSocket  /board
                    (lifecycle)            │  (the canvas)
                                           ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                            NestJS API + Gateway                           │
│                                                                           │
│   Controllers        BoardGateway            Schedulers                   │
│        │                  │                       │                       │
│        └──────────┬───────┴───────────┬───────────┘                       │
│                   ▼                   ▼                                   │
│            RoomService          DrawingService / SnapshotService          │
│                   │                   │                                   │
│                   └────────┬──────────┘                                   │
│                            ▼                                              │
│                      Repositories  →  PrismaService                       │
└────────────────────────────┬──────────────────────────────────────────────┘
                             │
              ┌──────────────┴──────────────┐
              ▼                             ▼
      ┌───────────────┐            ┌────────────────┐
      │  PostgreSQL   │            │     Redis      │
      │  system of    │            │  Socket.IO     │
      │  record       │            │  fan-out (opt) │
      └───────────────┘            └────────────────┘
```

### Layering rules

The codebase enforces a strict direction of dependency:

```
Controllers / Gateway   ← transport only: validate, delegate, broadcast
        ↓
     Services           ← ALL business rules live here
        ↓
   Repositories         ← ALL Prisma queries live here
        ↓
   PrismaService
```

* **No business logic in controllers or gateways.** They bind a transport to a
  DTO, call one service method, and map the result. Nothing else.
* **No Prisma outside repositories.** This gives every soft-delete filter exactly
  one home — a forgotten `deletedAt: null` is otherwise a classic source of
  "deleted things reappear" bugs.
* **The domain never learns about WebSockets.** When the cleanup job destroys a
  room it publishes `room.closed` on an in-process event bus; the gateway
  subscribes and forwards it. That is what keeps the module graph acyclic.

---

## Folder structure

```
drawboard/
├── backend/
│   ├── prisma.config.ts           # Prisma 7 CLI config (holds DATABASE_URL)
│   ├── prisma/
│   │   ├── schema.prisma          # models, enums, indexes (no connection URL)
│   │   ├── migrations/            # generated SQL migrations
│   │   └── seed.ts                # demo board for development
│   ├── src/
│   │   ├── main.ts                # bootstrap: helmet, CORS, Swagger, shutdown
│   │   ├── app.module.ts          # composition root, global pipes/filters
│   │   ├── swagger.ts             # OpenAPI + WebSocket event catalogue
│   │   ├── health-check.ts        # container HEALTHCHECK script
│   │   ├── config/                # typed configuration + Joi validation
│   │   ├── common/
│   │   │   ├── constants/
│   │   │   ├── decorators/
│   │   │   ├── exceptions/        # domain errors with stable codes
│   │   │   ├── filters/           # HTTP + WebSocket exception filters
│   │   │   ├── guards/            # WS throttler, WS room membership
│   │   │   ├── interceptors/      # logging, response envelope, timeout
│   │   │   ├── middlewares/       # request id
│   │   │   ├── pipes/             # WS validation pipe
│   │   │   └── utils/             # room codes, geometry, colour, password
│   │   ├── database/prisma/       # PrismaService + module
│   │   ├── shared/
│   │   │   ├── dto/
│   │   │   ├── events/            # in-process realtime event bus
│   │   │   └── types/             # ← the realtime contract (canonical copy)
│   │   └── modules/
│   │       ├── auth/              # anonymous identity tokens
│   │       ├── users/             # identity lifecycle
│   │       ├── room/              # rooms, participants, membership
│   │       ├── drawing/           # strokes, undo/redo, snapshots
│   │       ├── socket/            # BoardGateway, presence, Redis adapter
│   │       ├── scheduler/         # cleanup + snapshot cron jobs
│   │       └── health/            # liveness, readiness, metrics
│   ├── test/                      # ← ALL tests live here, mirroring src/
│   │   ├── common/utils/
│   │   ├── modules/{room,drawing,socket}/
│   │   └── e2e/
│   └── Dockerfile
│
├── frontend/
│   ├── src/
│   │   ├── app/                   # Next.js App Router
│   │   │   ├── layout.tsx
│   │   │   ├── page.tsx           # landing / join screen
│   │   │   ├── board/[code]/      # the board route
│   │   │   └── api/healthz/       # container health probe
│   │   ├── components/ui/         # shadcn/ui primitives
│   │   ├── features/
│   │   │   ├── canvas/            # CanvasEngine + DrawingCanvas
│   │   │   ├── toolbar/           # tool palette
│   │   │   └── room/              # presence, cursors, room info, shell
│   │   ├── hooks/                 # useBoardSession, useKeyboardShortcuts
│   │   ├── stores/                # 5 Zustand stores
│   │   ├── services/              # api.client, socket.client, env
│   │   ├── types/contract/        # ← mirrored realtime contract (generated)
│   │   ├── utils/                 # stroke path maths
│   │   └── lib/                   # cn()
│   └── Dockerfile
│
├── scripts/sync-contract.mjs      # keeps the two contract copies identical
├── docker-compose.yml
├── package.json                   # root task runner
├── README.md
└── DOCUMENTATION.md
```

### The shared contract

Event names and payload shapes must exist on both sides of the wire and must
never drift — a renamed event that only one side knows about is a bug no
compiler would catch, because each project type-checks in isolation.

`backend/src/shared/types/` is **canonical**. It is mirrored into
`frontend/src/types/contract/` by a script:

```bash
npm run sync:contract     # copy backend → frontend
npm run check:contract    # fail if they differ (run this in CI)
```

---

## Quick start

### Prerequisites

* Node.js ≥ 20.11
* Docker (for PostgreSQL and Redis)

### 1. Start the infrastructure

```bash
cp .env.example .env
npm run infra:up          # PostgreSQL + Redis
```

> **Ports already taken?** `.env` maps Postgres to host port **5433** and Redis
> to **6380** by default, so DrawBoard does not collide with a database you may
> already be running. Change `POSTGRES_PORT` / `REDIS_PORT` if you prefer.

### 2. Backend

```bash
cd backend
cp .env.example .env
# point DATABASE_URL at the host port from step 1:
#   postgresql://drawboard:drawboard@localhost:5433/drawboard?schema=public
#   REDIS_URL=redis://localhost:6380

npm install
npm run prisma:migrate:dev     # create the schema
npm run prisma:seed            # optional: a demo board at code DEMO24
npm run start:dev
```

The API is now on **http://localhost:4000**:

| | |
|---|---|
| REST | `http://localhost:4000/api/v1` |
| Swagger UI | `http://localhost:4000/api/docs` |
| OpenAPI JSON | `http://localhost:4000/api/docs-json` |
| WebSocket | `ws://localhost:4000/board` |
| Health | `http://localhost:4000/health` |

### 3. Frontend

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

Open **http://localhost:3000**, create a board, and share the code.

### Everything at once

From the repository root:

```bash
npm run install:all
npm run infra:up
npm run db:migrate
npm run dev:backend      # terminal 1
npm run dev:frontend     # terminal 2
```

---

## Environment variables

### Backend — `backend/.env`

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `4000` | HTTP + WebSocket port |
| `CLIENT_URL` | `http://localhost:3000` | Allowed browser origins (comma-separated) |
| `API_PREFIX` | `api` | REST mounts at `/{API_PREFIX}/v1` |
| `SWAGGER_ENABLED` | non-production | Serve Swagger UI |
| `DATABASE_URL` | — | **Required.** PostgreSQL connection string |
| `REDIS_URL` | *(empty)* | Optional. Enables the Socket.IO Redis adapter |
| `JWT_SECRET` | — | **Required.** ≥ 32 chars in production |
| `JWT_EXPIRES_IN` | `7d` | Token lifetime (`30m`, `12h`, `7d`) |
| `ROOM_EXPIRATION_MINUTES` | `30` | Inactivity before a room is reaped |
| `ROOM_CLEANUP_CRON` | `*/5 * * * *` | Cleanup schedule |
| `ROOM_CODE_LENGTH` | `6` | 6–8 |
| `SNAPSHOT_INTERVAL_MINUTES` | `5` | Snapshot sweep interval |
| `SNAPSHOT_MIN_STROKES` | `25` | New strokes needed to justify a snapshot |
| `SNAPSHOT_RETENTION` | `3` | Snapshots kept per room |
| `MAX_POINTS_PER_STROKE` | `4000` | Server-side clamp |
| `MAX_STROKES_PER_ROOM` | `20000` | Server-side clamp |
| `MAX_BRUSH_SIZE` | `120` | Server-side clamp |
| `STROKE_POINT_NORMALIZATION` | `false` | Also write the normalized `StrokePoint` projection |
| `THROTTLE_TTL` / `THROTTLE_LIMIT` | `60000` / `120` | REST rate limit |
| `WS_EVENTS_PER_SECOND` | `240` | Per-socket token-bucket rate |
| `LOG_LEVEL` | `debug` | Winston level |
| `LOG_TO_FILE` / `LOG_DIR` | `false` / `logs` | Rotating file transports |

The process **refuses to boot** on an invalid environment — a missing
`DATABASE_URL` is a startup error, not a 500 on the first request.

### Frontend — `frontend/.env.local`

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000/api/v1` | REST base |
| `NEXT_PUBLIC_SOCKET_URL` | `http://localhost:4000` | Socket origin (`/board` appended) |

> `NEXT_PUBLIC_*` values are **inlined at build time**. In Docker they must be
> passed as *build args*, not runtime env — see the compose file.

---

## Database schema

```
┌──────────────┐        ┌────────────────────┐        ┌──────────────┐
│    User      │───┬───▶│  RoomParticipant   │◀───────│    Room      │
│              │   │    │  @@unique(room,    │        │              │
│ displayName  │   │    │           user)    │        │ code UNIQUE  │
│ color        │   │    │  role, socketId    │        │ strokeSeq    │
│ isAnonymous  │   │    │  isActive, cursor  │        │ lastActivity │
│ deletedAt    │   │    └────────────────────┘        │ deletedAt    │
└──────────────┘   │                                  └──────┬───────┘
                   │    ┌────────────────────┐               │
                   └───▶│      Stroke        │◀──────────────┤
                        │                    │               │
                        │ sequence  ─┐       │               │
                        │ points JSONB│      │        ┌──────▼───────┐
                        │ min/max XY  │      │        │ RoomSnapshot │
                        │ deletedAt   │      │        │              │
                        │ deletionReason      │       │ sequence     │
                        └──────┬─────────────┘        │ payload JSONB│
                               │                      │ strokeCount  │
                        ┌──────▼───────┐              └──────────────┘
                        │ StrokePoint  │  optional normalized projection
                        │ idx, x, y, p │  (analytics / export only)
                        └──────────────┘
```

Every model has a UUID primary key, `createdAt`, `updatedAt`, purposeful
indexes, and `deletedAt` wherever history matters.

### Key design points

**Stroke geometry is a flat JSONB array.** Points are stored as
`[x0, y0, p0, x1, y1, p1, …]` rather than an array of objects — roughly 3×
smaller, because the keys are not repeated tens of thousands of times.

```prisma
model Stroke {
  sequence   Int    @map("sequence")     // per-room ordering
  pointCount Int    @map("point_count")
  points     Json   @db.JsonB            // flat [x, y, pressure, …]
  minX Float  minY Float  maxX Float  maxY Float   // AABB for culling

  deletedAt      DateTime?
  deletionReason StrokeDeletionReason?   // UNDO | ERASE | CLEAR

  @@unique([roomId, sequence])
  @@index([roomId, deletedAt, sequence])
  @@index([roomId, userId, deletionReason, sequence])  // drives redo
}
```

**`deletionReason` is what makes undo/redo correct.** Only a stroke removed by
`UNDO` may be resurrected by `REDO`. Without it, redo could silently reverse a
*different* user's eraser.

**`Room.strokeSequence` is incremented by the database, never the application:**

```ts
// room.repository.ts — atomic, so concurrent writers can never collide
const room = await tx.room.update({
  where: { id },
  data: { strokeSequence: { increment: 1 }, lastActivityAt: new Date() },
  select: { strokeSequence: true },
});
```

### Prisma 7 configuration

This project targets **Prisma 7**, which moved the connection URL out of
`schema.prisma`:

* `prisma.config.ts` supplies the URL to the **CLI** (migrate, studio, seed).
* The **runtime** client connects through a `pg` driver adapter in
  `PrismaService`.

```ts
// prisma/schema.prisma — no `url` here any more
datasource db {
  provider = "postgresql"
}
```

```ts
// prisma.config.ts — CLI only
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'ts-node prisma/seed.ts' },
  datasource: { url: process.env.DATABASE_URL as string },
});
```

```ts
// src/database/prisma/prisma.service.ts — runtime
super({
  adapter: new PrismaPg({ connectionString: config.database.url, max: 10 }),
  // …
});
```

`DATABASE_URL` is therefore still required at runtime — it is simply consumed by
the adapter instead of by the schema.

### Migrations

```bash
npm run prisma:migrate:dev      # create + apply (development)
npm run prisma:migrate:deploy   # apply only (production; runs on container start)
npm run prisma:studio           # browse the data
npm run prisma:seed             # demo board at code DEMO24
npm run db:reset                # drop and recreate — destroys all data
```

---

## REST API

Base URL: `/api/v1`. Full interactive docs at `/api/docs`.

### Response envelope

Every success is wrapped, so the client has exactly **one** shape to parse:

```json
{ "success": true, "data": { "…": "…" }, "timestamp": "2026-08-06T10:15:30.000Z" }
```

Every failure mirrors it, with a **stable machine-readable `code`** — branch on
that, never on the message text:

```json
{
  "success": false,
  "statusCode": 404,
  "code": "ROOM_NOT_FOUND",
  "message": "Room \"ZZZZZZ\" does not exist or has expired",
  "details": { "identifier": "ZZZZZZ" },
  "path": "/api/v1/rooms/ZZZZZZ",
  "method": "GET",
  "requestId": "a32b0cbb-1afe-425d-9e59-40bae3728991",
  "timestamp": "2026-08-06T10:15:30.000Z"
}
```

`/health*` is exempt — orchestrators expect the standard Terminus body.

### Endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/auth/anonymous` | Mint or re-issue an anonymous identity token |
| `POST` | `/auth/refresh` | Exchange a valid token for a fresh one |
| `GET` | `/auth/me` | Resolve the identity behind the current token |
| `POST` | `/rooms` | Create a board (returns its join code) |
| `GET` | `/rooms` | List public boards |
| `GET` | `/rooms/:id` | Fetch a board — `:id` accepts **a UUID or a join code** |
| `GET` | `/rooms/:id/participants` | Currently connected participants |
| `POST` | `/rooms/:id/join` | Register membership, resolve identity |
| `POST` | `/rooms/:id/leave` | Leave |
| `DELETE` | `/rooms/:id` | Delete the board and everything under it |
| `GET` | `/rooms/:id/strokes` | Full board state (snapshot + delta) |
| `GET` | `/rooms/:id/strokes/delta?since=N` | Strokes added/removed since a sequence |
| `GET` | `/rooms/:id/snapshots` | Snapshot metadata |
| `POST` | `/rooms/:id/snapshots` | Force a snapshot now |
| `POST` | `/users` | Create a user |
| `GET` | `/users/:id` | Public profile |
| `PATCH` | `/users/:id` | Update name / colour |
| `GET` | `/health` | Full check (database + memory) |
| `GET` | `/health/live` | Liveness — touches no dependency |
| `GET` | `/health/ready` | Readiness — checks the database |

> Note the three health probes are distinct on purpose: a database blip must not
> get a perfectly healthy container killed, so `/health/live` checks nothing
> external, while `/health/ready` pulls the replica from the load balancer.

### Example

```bash
# Create a board
curl -X POST http://localhost:4000/api/v1/rooms \
  -H 'content-type: application/json' \
  -d '{"name":"Sprint 42 retro","ownerDisplayName":"Ada"}'

# → { "success": true, "data": { "code": "AB12CD", "id": "…", … } }

# Fetch it by code
curl http://localhost:4000/api/v1/rooms/AB12CD

# Join
curl -X POST http://localhost:4000/api/v1/rooms/AB12CD/join \
  -H 'content-type: application/json' \
  -d '{"displayName":"Grace"}'
```

---

## WebSocket API

Namespace **`/board`**. Authentication is optional; when a token is supplied the
server uses the identity it *proves* and ignores any `userId` the client claims.

```ts
import { io } from 'socket.io-client';

const socket = io('http://localhost:4000/board', {
  transports: ['websocket', 'polling'],
  auth: { token: accessToken },   // optional
});

socket.emit('join-room', { roomCode: 'AB12CD', displayName: 'Ada' });

socket.on('room-state',    ({ room, participants, you }) => { /* persist you.id */ });
socket.on('drawing-state', ({ strokes, sequence })       => { /* replay */ });
```

### Client → Server

| Event | Payload | Notes |
|---|---|---|
| `join-room` | `{ roomCode, userId?, displayName?, color?, password? }` | Replies `room-state` then `drawing-state` |
| `leave-room` | `{ roomId }` | Disconnecting does this implicitly |
| `draw-start` | `{ strokeId, roomId, tool, color, brushSize, opacity, point }` | Relayed with **no** database round trip |
| `draw-move` | `{ strokeId, roomId, points[] }` | Batched, flushed on animation frames |
| `draw-end` | `{ strokeId, roomId, …style, points[] }` | Full authoritative geometry; persisted here |
| `erase` | `{ roomId, strokeIds[] }` | Object eraser |
| `undo` | `{ roomId }` | Your own most recent stroke only |
| `redo` | `{ roomId }` | Your own most recently undone stroke |
| `clear-board` | `{ roomId }` | Removes every visible stroke |
| `cursor-update` | `{ roomId, x, y, visible? }` | Throttled client-side |
| `sync-request` | `{ roomId, sinceSequence }` | Catch-up delta |
| `heartbeat` | `{ sentAt }` | Answered with `connection-status` |

### Server → Client

| Event | Payload | Notes |
|---|---|---|
| `room-state` | `{ room, participants, you }` | **Persist `you.id`** — it owns your undo history |
| `drawing-state` | `{ roomId, strokes[], sequence, snapshotId, fromSnapshot }` | Full replay |
| `sync-response` | `{ roomId, strokes[], sequence, removedStrokeIds[] }` | Answer to `sync-request` |
| `user-joined` | `{ roomId, participant, activeParticipantCount }` | |
| `user-left` | `{ roomId, userId, participantId, activeParticipantCount }` | |
| `draw-start` | `{ strokeId, roomId, userId, …style, point }` | A peer started drawing |
| `draw-move` | `{ strokeId, roomId, userId, points[] }` | |
| `draw-end` | `{ strokeId, roomId, userId, sequence, createdAt }` | **No points** — peers already have them |
| `erase` | `{ roomId, userId, strokeIds[] }` | Also cancels strokes abandoned by a disconnect |
| `undo` | `{ roomId, userId, strokeId }` | Remove this stroke |
| `redo` | `{ roomId, userId, stroke }` | Full geometry — peers may have discarded it |
| `clear-board` | `{ roomId, userId, clearedStrokeIds[] }` | |
| `cursor-update` | `{ roomId, userId, displayName, color, x, y, visible }` | |
| `connection-status` | `{ status, socketId, serverTime, sentAt?, roomId? }` | |
| `room-closed` | `{ roomId, reason }` | Expired or deleted — stop emitting |
| `exception` | `{ event, statusCode, code, message, details?, timestamp }` | **Connection stays open** |

### Coordinates

All point and cursor coordinates are in **board (world) space** and are
independent of zoom and pan, so clients at different zoom levels stay
consistent.

---

## Development

Root task runner:

```bash
npm run dev:backend       # Nest in watch mode
npm run dev:frontend      # Next dev server
npm run build             # build both
npm run typecheck         # both projects
npm run lint
npm run test              # backend unit + integration tests
npm run sync:contract     # backend types → frontend
npm run infra:up          # Postgres + Redis
npm run infra:down
```

### Keyboard shortcuts

| Key | Action |
|---|---|
| `P` / `H` / `E` | Pencil / Highlighter / Eraser |
| `⌘Z` / `Ctrl+Z` | Undo |
| `⌘⇧Z` / `Ctrl+Y` | Redo |
| `Space` + drag | Pan |
| Middle-drag | Pan |
| `⌘`/`Ctrl` + wheel | Zoom |
| Two-finger pinch | Zoom + pan (touch) |
| `+` / `-` / `0` | Zoom in / out / reset |
| `⌥`/`Alt` + eraser | Object eraser (removes whole strokes) |

---

## Testing

**All tests live in `backend/test/`, mirroring the `src/` layout** — no spec
files beside the source. Imports use the `@app/*` alias so they stay stable
regardless of nesting:

```ts
import { RoomService } from '@app/modules/room/room.service';
```

```
backend/test/
├── common/utils/          # pure unit tests (room codes, geometry)
├── modules/room/          # service tests with mocked repositories
├── modules/drawing/       # undo/redo, snapshots, limits
├── modules/socket/        # gateway tests with a fake socket
└── e2e/                   # HTTP + socket integration (needs a database)
```

```bash
npm test                   # unit + service + gateway
npm run test:cov           # with coverage
npm run test:e2e           # integration — requires Postgres running
npm run test:watch
```

---

## Production deployment

> **Deploying to Vercel?** The frontend deploys there cleanly; the backend
> cannot (Vercel Functions cannot host a WebSocket server or in-process cron).
> See **[DEPLOYMENT.md](./DEPLOYMENT.md)** for the split-deployment guide.

### Docker Compose

```bash
cp .env.example .env
# EDIT .env — set a real JWT_SECRET and POSTGRES_PASSWORD

docker compose up -d --build
docker compose logs -f backend frontend
```

This brings up four services with health checks and correct startup ordering:

| Service | Port | Notes |
|---|---|---|
| `postgres` | 5433→5432 | Named volume, data checksums enabled |
| `redis` | 6380→6379 | `allkeys-lru`, 256 MB cap |
| `backend` | 4000 | Runs `prisma migrate deploy` on start |
| `frontend` | 3000 | Next.js standalone output |

### Image design

Both Dockerfiles are multi-stage:

* **Backend** — `deps` (production modules + Prisma client) → `build` (compile)
  → `production` (runtime only, ~180 MB instead of ~1.1 GB). Runs as the `node`
  user under `tini`, so `SIGTERM` reaches Node and the graceful-shutdown hooks
  actually run.
* **Frontend** — Next.js `output: 'standalone'` traces the module graph and
  emits only what is imported (~40 MB). `NEXT_PUBLIC_*` are **build args**,
  because they are inlined into the bundle at build time.

### Production checklist

- [ ] `JWT_SECRET` ≥ 32 random characters (boot **fails** on the default)
- [ ] `POSTGRES_PASSWORD` changed from `drawboard`
- [ ] `CLIENT_URL` set to your real origin(s)
- [ ] `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_SOCKET_URL` passed as **build args**
- [ ] `REDIS_URL` set if running more than one backend replica
- [ ] `SWAGGER_ENABLED=false` if the API is public
- [ ] `LOG_LEVEL=info`
- [ ] TLS terminated upstream; proxy idle timeout **> 25 s** (the socket ping timeout)
- [ ] Proxy configured for WebSocket upgrade
- [ ] `/health/ready` wired to the load balancer, `/health/live` to the orchestrator

### Scaling out

The gateway is horizontally scalable as soon as `REDIS_URL` is set — the
Socket.IO Redis adapter republishes every room broadcast across the cluster.
Presence counts use `fetchSockets()`, which is adapter-aware, so they stay
correct regardless of which replica a user lands on.

Without Redis the server runs on the in-memory adapter, which is correct for a
single node and removes a dependency from local development.

---

## Troubleshooting

<details>
<summary><b>Port 5432 or 6379 is already allocated</b></summary>

Another Postgres/Redis is running on your machine. The compose file maps to
**5433** and **6380** by default for exactly this reason; adjust
`POSTGRES_PORT` / `REDIS_PORT` in `.env`, then update `DATABASE_URL` and
`REDIS_URL` in `backend/.env` to match.
</details>

<details>
<summary><b>Backend exits immediately with a config error</b></summary>

Environment validation is fail-fast by design. The message names every invalid
variable. The usual causes are a missing `DATABASE_URL` or, in production, a
`JWT_SECRET` shorter than 32 characters or left at the example value.
</details>

<details>
<summary><b>The board loads but stays "Connecting"</b></summary>

1. Is the API up? `curl http://localhost:4000/health/live`
2. Does `CLIENT_URL` include the origin you are browsing from? A mismatch shows
   as a CORS error in the browser console.
3. Is `NEXT_PUBLIC_SOCKET_URL` the **origin only** (no `/board` suffix)?
4. Behind a proxy, confirm WebSocket upgrade headers are forwarded.
</details>

<details>
<summary><b>Strokes appear for me but not for others</b></summary>

Running more than one backend replica without Redis. Each process keeps its
rooms in memory, so replicas never see each other's broadcasts. Set `REDIS_URL`
— the log line `Socket.IO Redis adapter connected` confirms it took effect.
</details>

<details>
<summary><b>My board vanished</b></summary>

Rooms are reaped after `ROOM_EXPIRATION_MINUTES` (default 30) of inactivity.
Connected clients receive `room-closed` with `reason: "expired"`. Raise the
value for longer-lived boards.
</details>

<details>
<summary><b>Undo is greyed out even though the board has strokes</b></summary>

Working as intended — you can only undo **your own** strokes. If it is greyed
out for strokes you *did* draw, your identity changed: the browser's
`localStorage` key `drawboard.identity` holds the user id that owns them, and
clearing site data starts a new identity.
</details>

<details>
<summary><b>Your editor underlines <code>url</code> in schema.prisma</b></summary>

You are on Prisma 6. This project targets **Prisma 7**, which removed `url` from
the datasource block — the URL now lives in `prisma.config.ts` and reaches the
runtime through a driver adapter. Run `npm install` in `backend/` to pick up
Prisma 7, then `npx prisma validate` to confirm.
</details>

<details>
<summary><b>"PrismaClient was instantiated without any options"</b></summary>

Prisma 7 requires a driver adapter. Any script constructing its own client (a
one-off migration script, a custom seed) must pass one:

```ts
import { PrismaPg } from '@prisma/adapter-pg';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
```
</details>

<details>
<summary><b>`prisma generate` or `migrate deploy` fails in Docker</b></summary>

Two requirements: Alpine needs `openssl` (installed in every stage of the
backend Dockerfile), and `prisma.config.ts` must be present in any stage that
runs a Prisma command — including the production stage, because migrations are
applied at container start. The Prisma CLI is a **runtime** dependency for that
reason, not a dev one.
</details>

<details>
<summary><b>Frontend build points at the wrong API</b></summary>

`NEXT_PUBLIC_*` are inlined at **build** time. Setting them as runtime
environment variables has no effect — rebuild the image with the correct
`--build-arg` values.
</details>

<details>
<summary><b>Type errors after editing the realtime contract</b></summary>

Run `npm run sync:contract` from the repository root. The backend copy is
canonical; the frontend copy is generated and marked read-only.
</details>

---

## Licence

MIT
# drawboard
