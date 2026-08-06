# DrawBoard — Technical Documentation

This document explains **how DrawBoard works and why it is built this way**. The
[README](./README.md) covers setup and API reference; this one covers the
engineering decisions — the synchronisation model, the undo/redo algorithm, the
rendering pipeline, and the failure modes each design guards against.

---

## Table of contents

1. [The central idea: events, not pixels](#1-the-central-idea-events-not-pixels)
2. [The realtime contract](#2-the-realtime-contract)
3. [Data model deep dive](#3-data-model-deep-dive)
4. [The synchronisation protocol](#4-the-synchronisation-protocol)
5. [Undo, redo and erase](#5-undo-redo-and-erase)
6. [Snapshots and compaction](#6-snapshots-and-compaction)
7. [The rendering engine](#7-the-rendering-engine)
8. [State management on the client](#8-state-management-on-the-client)
9. [Identity and presence](#9-identity-and-presence)
10. [Room lifecycle and cleanup](#10-room-lifecycle-and-cleanup)
11. [Validation, errors and security](#11-validation-errors-and-security)
12. [Performance engineering](#12-performance-engineering)
13. [Scaling out](#13-scaling-out)
14. [Observability](#14-observability)
15. [Testing strategy](#15-testing-strategy)
16. [Extending the system](#16-extending-the-system)

---

## 1. The central idea: events, not pixels

Every design decision in this codebase follows from one rule:

> **Only vector drawing events are synchronised. Never images.**

A naïve collaborative canvas broadcasts the rendered bitmap — `toDataURL()` on
every change. That approach fails on every axis that matters:

| | Bitmap sync | Event sync (this project) |
|---|---|---|
| Payload per change | 200 KB–2 MB PNG | ~2 KB of coordinates |
| Resolution | Fixed at capture time | Infinite — re-rendered per client |
| Zoom | Blurry | Crisp at any level |
| Undo | Impossible without full history of images | Remove one row |
| Late joiner | Download a full image | Replay a stroke list |
| Storage | Grows in megabytes | Grows in kilobytes |
| Per-user attribution | None | Every stroke has an author |

So a stroke is modelled as data:

```ts
// backend/src/shared/types/drawing.types.ts
export interface SerializedStroke extends StrokeStyle {
  id: string;         // client-generated UUID
  roomId: string;
  userId: string;
  sequence: number;   // server-assigned, per-room ordering
  points: StrokePointData[];
  createdAt: string;
}

export interface StrokePointData {
  x: number;   // world coordinate — independent of zoom/pan
  y: number;
  p?: number;  // normalised pressure 0..1
}
```

Everything else — persistence, replay, undo, snapshots, export — is a
consequence of having chosen this representation.

### World coordinates

Points are stored and transmitted in **board (world) space**, never screen
space. If they were in screen pixels, two users at different zoom levels or
window sizes would disagree about where a stroke is.

The conversion happens once, at the input boundary, using Fabric's scene point:

```ts
// frontend/src/features/canvas/canvas-engine.ts
private toStrokePoint(event: TPointerEventInfo): StrokePointData {
  const scene = event.scenePoint;   // already in world space
  const native = event.e as PointerEvent;
  const pressure = typeof native.pressure === 'number' && native.pressure > 0
    ? native.pressure
    : 0.5;                          // mouse and most touch report 0

  return {
    x: Math.round(scene.x * 100) / 100,   // 2 dp is well below a pixel
    y: Math.round(scene.y * 100) / 100,
    p: Math.round(pressure * 1000) / 1000,
  };
}
```

Rounding to two decimals is not cosmetic — it removes ~40% of the JSON payload
for precision no display can resolve.

---

## 2. The realtime contract

Event names and payload shapes have to exist on both sides of the wire. If they
drift, a renamed event silently stops being delivered and **no compiler catches
it**, because the two projects type-check independently.

The contract is therefore a single set of files, declared canonical in the
backend and mirrored to the frontend:

```ts
// backend/src/shared/types/socket-events.ts
export const ClientEvent = {
  JOIN_ROOM: 'join-room',
  DRAW_START: 'draw-start',
  DRAW_MOVE: 'draw-move',
  DRAW_END: 'draw-end',
  UNDO: 'undo',
  // …
} as const;

export interface ClientToServerEvents {
  [ClientEvent.JOIN_ROOM]: (payload: JoinRoomPayload) => void;
  [ClientEvent.DRAW_START]: (payload: DrawStartPayload) => void;
  // …
}
```

Both ends parameterise Socket.IO with those maps, so `emit` and `on` are fully
typed:

```ts
// backend — the gateway
type BoardServer = Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

// frontend — the client
export type BoardSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
```

A typo in an event name, or a payload missing a field, is now a build error on
both sides.

### Keeping the copies honest

```bash
npm run sync:contract     # backend → frontend
npm run check:contract    # CI: exit 1 if they differ
```

`scripts/sync-contract.mjs` copies the files with a generated header marking
them read-only. This was chosen over a shared workspace package deliberately: a
shared package would couple the two build pipelines and require an intermediate
build step, for a handful of files that change rarely.

### Inbound vs outbound style types

One subtlety worth calling out. `opacity` is **optional inbound** (the server
applies a default) but **always present outbound**. Rather than making it
optional everywhere and relying on every call site to remember, the asymmetry is
encoded in the types:

```ts
export interface StrokeStyle {
  tool: DrawingToolName;
  color: string;
  brushSize: number;
  opacity: number;           // always resolved
}

export interface StrokeStyleInput extends Omit<StrokeStyle, 'opacity'> {
  opacity?: number;          // client may omit
}
```

Now the compiler enforces that a broadcast can never carry an undefined opacity.

---

## 3. Data model deep dive

### Why points are a flat JSONB array

Points are stored as `[x0, y0, p0, x1, y1, p1, …]`, not as an array of objects:

```ts
// backend/src/common/utils/stroke-geometry.util.ts
export const flattenPoints = (points: StrokePointData[]): number[] => {
  const flat: number[] = new Array(points.length * 3);
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    flat[i * 3]     = round(point.x);
    flat[i * 3 + 1] = round(point.y);
    flat[i * 3 + 2] = round(point.p ?? 0.5, 3);
  }
  return flat;
};
```

`[{"x":1,"y":2,"p":0.5}]` repeats the keys for every single sample. At 500 points
per stroke and 10 000 strokes per board that is millions of redundant bytes.
The flat form is roughly **3× smaller** in JSONB.

The objects are reconstructed on read:

```ts
export const inflatePoints = (flat: unknown): StrokePointData[] => {
  if (!Array.isArray(flat)) return [];        // corrupt/legacy value → no stroke
  const points: StrokePointData[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) {
    const x = Number(flat[i]);
    const y = Number(flat[i + 1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({ x, y, p: Number(flat[i + 2]) || 0.5 });
  }
  return points;
};
```

Note the defensive shape: a board replay must **degrade**, never throw. One
corrupt row should cost you one stroke, not the whole board.

### Why not a normalized `StrokePoint` table?

There is one, but it is opt-in and off the render path:

```prisma
model StrokePoint {
  strokeId String @map("stroke_id") @db.Uuid
  idx      Int
  x        Float
  y        Float
  pressure Float  @default(0.5)

  @@unique([strokeId, idx])
}
```

Reading a board through this table would mean **hundreds of thousands of rows**
where the JSONB approach reads a few hundred. It exists for analytics and
export, is written asynchronously behind `STROKE_POINT_NORMALIZATION=true`, and
failure to write it never fails a draw:

```ts
if (this.config.drawing.normalizeStrokePoints) {
  void this.writeNormalizedPoints(stroke.id, points).catch((error) =>
    this.logger.warn('normalized point projection failed', { /* … */ }),
  );
}
```

### Bounding boxes

Every stroke stores its axis-aligned bounding box:

```prisma
minX Float  minY Float  maxX Float  maxY Float
```

This makes viewport culling and hit testing expressible **in SQL** rather than
requiring every stroke's geometry to be deserialised first. An empty stroke
returns a zero-box rather than `±Infinity` — infinities in these columns would
poison every culling query for the whole room:

```ts
export const computeBounds = (points: StrokePointData[]): StrokeBounds => {
  if (points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  // …
};
```

### Prisma 7: config file + driver adapter

Prisma 7 removed the connection URL from `schema.prisma`. The schema is now pure
structure — safe to commit, safe to read, environment-free:

```prisma
datasource db {
  provider = "postgresql"
}
```

The URL reaches the two consumers separately:

```ts
// prisma.config.ts — the CLI (migrate, studio, seed)
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'ts-node prisma/seed.ts' },
  datasource: { url: process.env.DATABASE_URL as string },
});
```

```ts
// PrismaService — the running application, via a pg driver adapter
super({
  adapter: new PrismaPg({
    connectionString: config.database.url,
    max: DATABASE_POOL_SIZE,          // pool sizing now belongs to the app
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  }),
  // …
});
```

The adapter model is an improvement worth noting: connection pooling is now
configured in application code, next to everything else that governs runtime
behaviour, rather than being buried in a URL query string.

Two operational consequences:

* Any standalone script that builds its own client (the seed, a one-off
  migration) must pass an adapter too — a bare `new PrismaClient()` now throws.
* `prisma.config.ts` must ship in the production image, because migrations run
  at container start. The Prisma CLI is therefore a **runtime** dependency.

### The sequence counter

`Room.strokeSequence` gives every stroke a deterministic per-room order. It is
incremented **by the database**:

```ts
// backend/src/modules/room/room.repository.ts
async allocateStrokeSequence(id: string, tx?: Prisma.TransactionClient): Promise<number> {
  const room = await (tx ?? this.prisma).room.update({
    where: { id },
    data: { strokeSequence: { increment: 1 }, lastActivityAt: new Date() },
    select: { strokeSequence: true },
  });
  return room.strokeSequence;
}
```

A read-then-write in application code would hand the same number to two
concurrent writers and violate `@@unique([roomId, sequence])`. Letting Postgres
do the increment is the only formulation that is correct under concurrency.

The sequence is also the **sync cursor**: "give me everything after N" is the
entire catch-up protocol.

---

## 4. The synchronisation protocol

### The three-phase stroke

A stroke is not one event but three, and the split is deliberate:

```
draw-start ──▶ relayed immediately, no database          (peers see ink appear)
draw-move  ──▶ relayed immediately, batched per frame    (the line grows)
draw-end   ──▶ PERSISTED, then a tiny commit broadcast   (it becomes durable)
```

```ts
// backend/src/modules/socket/board.gateway.ts
@SubscribeMessage(ClientEvent.DRAW_START)
@UseGuards(WsInRoomGuard)
handleDrawStart(@ConnectedSocket() client: BoardSocket, @MessageBody() dto: DrawStartDto): void {
  const { userId, roomId } = client.data;

  this.activeStrokes.start({ strokeId: dto.strokeId, roomId: roomId!, userId, socketId: client.id });

  // Synchronous relay. The whole point of splitting start/move/end is that
  // peers see ink at *network* latency, not *database* latency.
  client.to(roomId!).emit(ServerEvent.DRAW_START, {
    strokeId: dto.strokeId, roomId: roomId!, userId,
    tool: dto.tool, color: dto.color, brushSize: dto.brushSize,
    opacity: dto.opacity ?? 1, point: dto.point,
  });
}
```

If every `draw-move` were persisted, a single user drawing at 60 Hz would
generate 60 writes per second. Ten users would generate 600. The database would
be the bottleneck for something no one needs durable until the stroke is
finished.

### Why `draw-end` carries the full geometry

The client sends the **complete** point list at the end, even though peers
already streamed it:

```ts
export class DrawEndDto extends StrokeStyleDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50_000)
  @ValidateNested({ each: true }) @Type(() => PointDto)
  points!: PointDto[];
}
```

The alternative — reassembling the stroke server-side from the `draw-move`
stream — means a single dropped or out-of-order frame silently corrupts what
gets persisted. Sending authoritative geometry once, at the end, makes the
stored stroke exactly what the author drew.

### Why the `draw-end` *broadcast* carries no geometry

```ts
// Peers already streamed the points; resending them would double the
// bandwidth cost of every stroke.
client.to(roomId!).emit(ServerEvent.DRAW_END, {
  strokeId: serialized.id, roomId: roomId!, userId,
  sequence: serialized.sequence, createdAt: serialized.createdAt,
});

// The author needs the sequence too — it is their sync cursor.
client.emit(ServerEvent.DRAW_END, { /* same payload */ });
```

Peers use the commit frame to promote their overlay copy into a permanent
object. The author uses it purely to advance their sync cursor.

### The mid-stroke joiner

A client that joins *while* someone is drawing never saw `draw-start`, so
`commitRemoteStroke` has nothing to promote. Rather than leave a gap, it
self-heals:

```ts
// frontend/src/hooks/use-board-session.ts
socketClient.on(ServerEvent.DRAW_END, (payload) => {
  useCanvasStore.getState().setSequence(payload.sequence);
  if (payload.userId === selfIdRef.current) return;   // ours, already committed

  const engine = getCanvasEngine();
  const committed = engine?.commitRemoteStroke(payload.strokeId) ?? false;

  // Never saw this stroke start — we joined mid-stroke. Ask for the geometry
  // instead of leaving a hole in the board.
  if (!committed && !engine?.hasStroke(payload.strokeId)) {
    resync();
  }
});
```

### Joining: snapshot + delta

```
Client                          Server
  │  join-room {roomCode}  ──────▶
  │                               resolve identity, upsert participant
  │  ◀── room-state              (who you are, who else is here)
  │  ◀── drawing-state           (latest snapshot + strokes since)
  │  ◀── connection-status       (authenticated)
  │
  │  … live events …
```

The order matters: a client must know *who it is* before it receives strokes,
because attribution drives its undo stack.

### Reconnection

Socket.IO reconnects automatically. The client distinguishes a first connection
from a recovery, because only the latter needs a catch-up:

```ts
// frontend/src/services/socket.client.ts
socket.on('connect', () => {
  this.options.onStateChange?.('connected');
  this.startHeartbeat();

  if (this.hasConnectedOnce) {
    this.options.onReconnect?.();   // re-join, then sync
  }
  this.hasConnectedOnce = true;
});
```

```ts
onReconnect: () => {
  emitJoin();   // the server has forgotten this socket
  resync();     // then ask for everything missed
},
```

And `sync-request` is a pure delta:

```ts
socketClient.emit(ClientEvent.SYNC_REQUEST, {
  roomId,
  sinceSequence: useCanvasStore.getState().sequence,
});
```

The response contains both additions **and removals**, because strokes may have
been undone or erased while the client was away:

```ts
async getBoardDelta(roomId: string, sinceSequence: number): Promise<BoardDelta> {
  const [strokes, removedStrokeIds] = await Promise.all([
    this.strokeRepository.findVisibleByRoom(roomId, sinceSequence),
    this.strokeRepository.findRemovedIds(roomId, sinceSequence),
  ]);
  return { strokes: strokes.map(StrokeEntity.toSerialized), sequence: /* … */, removedStrokeIds };
}
```

### Abandoned strokes

If an author disconnects mid-stroke, every peer is left holding a half-drawn
line that will never be committed — and that **no future resync would remove**,
because it was never persisted. The gateway explicitly cancels them:

```ts
async handleDisconnect(client: BoardSocket): Promise<void> {
  // Cancel anything the client was mid-way through drawing.
  for (const stroke of this.activeStrokes.releaseSocket(client.id)) {
    client.to(stroke.roomId).emit(ServerEvent.ERASE, {
      roomId: stroke.roomId, userId: stroke.userId, strokeIds: [stroke.strokeId],
    });
  }
  // …
}
```

`ActiveStrokeRegistry` also sweeps entries older than 60 s, so a client that
emits `draw-start` and simply never finishes (a paused debugger, a killed
renderer) cannot leak memory.

---

## 5. Undo, redo and erase

### The requirement

> Each user undoes only **their own** strokes. Redo restores removed strokes.
> Both synchronise across all users.

Collaborative undo that reaches across users is the single most confusing
behaviour a shared canvas can have — you draw something, and it vanishes because
a colleague pressed ⌘Z.

### The mechanism: soft delete with a reason

```prisma
model Stroke {
  deletedAt      DateTime?
  deletionReason StrokeDeletionReason?   // UNDO | ERASE | CLEAR

  @@index([roomId, userId, deletionReason, sequence])
}
```

The reason column is what makes redo correct. Consider:

1. Ada draws stroke A.
2. Grace erases stroke A with the object eraser.
3. Ada presses redo.

Without `deletionReason`, redo would find "Ada's most recently deleted stroke",
restore A, and silently reverse Grace's action. With it, redo only ever considers
strokes removed **by that user's own undo**:

```ts
// backend/src/modules/drawing/stroke.repository.ts
findLatestUndoneByUser(roomId: string, userId: string, tx?: Prisma.TransactionClient) {
  return (tx ?? this.prisma).stroke.findFirst({
    where: { roomId, userId, deletedAt: { not: null }, deletionReason: 'UNDO' },
    orderBy: { sequence: 'desc' },
  });
}
```

### Undo

```ts
// backend/src/modules/drawing/drawing.service.ts
async undo(roomId: string, userId: string): Promise<{ strokeId: string }> {
  const strokeId = await this.prisma.transaction(async (tx) => {
    const stroke = await this.strokeRepository.findLatestVisibleByUser(roomId, userId, tx);
    if (!stroke) throw new NothingToUndoException();

    await this.strokeRepository.softDelete([stroke.id], 'UNDO', tx);
    await this.roomRepository.touchActivity(roomId, tx);
    return stroke.id;
  });

  return { strokeId };
}
```

Scoping to `userId` is structural — the query cannot return another user's
stroke, so the isolation cannot be bypassed by a malicious payload.

### Redo invalidation

Standard editor semantics: drawing something new after an undo makes the undone
work unreachable. This happens **inside the same transaction** as the new stroke,
so the two can never diverge:

```ts
const stroke = await this.prisma.transaction(async (tx) => {
  const sequence = await this.roomRepository.allocateStrokeSequence(roomId, tx);
  const created  = await this.strokeRepository.create({ /* … */ }, tx);

  // New work invalidates this user's redo history.
  await this.strokeRepository.purgeRedoStack(roomId, userId, tx);

  return created;
});
```

`purgeRedoStack` hard-deletes those rows, which doubles as garbage collection.

### The server is the authority

The client tracks undo/redo availability only to enable and disable buttons. It
never decides *which* stroke is affected:

```ts
// backend — broadcast to the WHOLE room, including the author
this.server.to(roomId!).emit(ServerEvent.UNDO, { roomId: roomId!, userId, strokeId });
```

Note `this.server.to(...)` (everyone) rather than `client.to(...)` (peers only).
The author's canvas follows the server's answer rather than guessing locally,
which keeps every client byte-identical.

### Why redo carries the full stroke

```ts
this.server.to(roomId!).emit(ServerEvent.REDO, { roomId: roomId!, userId, stroke });
```

Peers removed the stroke from their scene when it was undone — they no longer
have its geometry. Undo can be a bare id; redo cannot.

### Two erasers

| | Mechanism | Persists as |
|---|---|---|
| **Pixel eraser** | A stroke with `globalCompositeOperation: 'destination-out'` | A normal `Stroke` row with `tool: ERASER` |
| **Object eraser** (⌥/Alt) | Geometric hit test, removes whole strokes | Soft delete with `deletionReason: ERASE` |

Modelling the pixel eraser as *just another stroke* is what makes it replay,
undo, redo and snapshot through exactly the same machinery as ink — no special
cases anywhere:

```ts
// frontend/src/features/canvas/canvas-engine.ts
return new Path(data, {
  stroke: style.color,
  strokeWidth: style.brushSize,
  globalCompositeOperation: style.tool === 'ERASER' ? 'destination-out' : 'source-over',
  // …
});
```

The object eraser tests distance to each **segment**, not to sample points, so a
long straight line is erasable anywhere along it:

```ts
// frontend/src/utils/stroke-path.ts
export const distanceToSegmentSquared = (p, a, b): number => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;

  // Projection parameter, clamped so the nearest point stays on the segment.
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return (p.x - (a.x + t * dx)) ** 2 + (p.y - (a.y + t * dy)) ** 2;
};
```

A point-only test would leave gaps wherever the samples happened to be far apart.

### Server-side re-scoping

The object eraser sends ids from a client-side hit test. The server does not
trust them:

```ts
async erase(roomId: string, userId: string, strokeIds: string[]) {
  const removed = await this.prisma.transaction(async (tx) => {
    // Re-scope to the room: a client cannot erase strokes on a board it is
    // not in, even if it guesses valid ids.
    const owned = await tx.stroke.findMany({
      where: { id: { in: strokeIds }, roomId, deletedAt: null },
      select: { id: true },
    });
    // …
  });
}
```

---

## 6. Snapshots and compaction

### The problem

A board that has accumulated 10 000 strokes costs 10 000 rows to join. Join time
grows linearly with the board's entire history — including work that was undone
years ago.

### The solution

A snapshot is one row holding every *visible* stroke up to a sequence:

```prisma
model RoomSnapshot {
  sequence    Int    // covers every visible stroke with sequence <= this
  strokeCount Int
  sizeBytes   Int
  payload     Json   @db.JsonB   // SerializedStroke[]

  @@unique([roomId, sequence])
}
```

Joining then reads **one row plus whatever happened since**:

```ts
async getBoardState(roomId: string): Promise<BoardState> {
  const snapshot = await this.snapshotRepository.findLatest(roomId);

  if (!snapshot) {
    const strokes = await this.strokeRepository.findVisibleByRoom(roomId);
    return { strokes: strokes.map(StrokeEntity.toSerialized), /* … */ fromSnapshot: false };
  }

  const base  = this.readSnapshotPayload(snapshot.payload);
  const delta = await this.strokeRepository.findVisibleByRoom(roomId, snapshot.sequence);

  // Strokes inside the snapshot may have been undone or erased afterwards;
  // drop them so a replay never resurrects removed work.
  const removedIds = new Set(await this.strokeRepository.findRemovedIds(roomId, snapshot.sequence));

  return {
    strokes: [
      ...base.filter((stroke) => !removedIds.has(stroke.id)),
      ...delta.map(StrokeEntity.toSerialized),
    ],
    sequence: Math.max(snapshot.sequence, delta.at(-1)?.sequence ?? 0),
    snapshotId: snapshot.id,
    fromSnapshot: true,
  };
}
```

That `removedIds` filter is essential. A snapshot is a point-in-time copy; work
undone *after* it was taken is still inside the payload. Without the filter,
every undo would be reversed the next time someone joined.

### A snapshot is a cache, never the source of truth

The strokes it compacts remain on disk. A corrupt or missing snapshot degrades
*performance*, not *correctness* — the code simply falls back to replaying rows.

### When snapshots are taken

Two filters, so the job does not rewrite identical payloads forever:

```ts
// Only rooms touched within the last interval are considered…
const since = new Date(Date.now() - this.config.room.snapshotIntervalMinutes * 60_000);
const rooms = await this.roomRepository.findActiveSince(since);
```

```ts
// …and only if enough new strokes justify a row.
if (!force && newStrokeCount < snapshotMinStrokes) {
  return { snapshot: null, skipped: true, reason: `only ${newStrokeCount} new strokes` };
}
```

`SNAPSHOT_RETENTION` (default 3) generations are kept — an older snapshot is a
usable recovery point if the newest turns out to be bad.

### Compaction

Once a snapshot exists, strokes removed *before* its sequence are unreachable —
by definition they are absent from its payload. They can be dropped permanently:

```ts
const graceCutoff = new Date(Date.now() - this.config.room.expirationMinutes * 60_000);
report.compactedStrokes += await this.snapshotService.compactRemovedStrokes(room.id, graceCutoff);
```

The grace period keeps redo working for anything undone recently. This is what
stops the `strokes` table growing without bound on a long-lived board.

---

## 7. The rendering engine

### Two layers, two lifetimes

```
┌──────────────────────────────────────────────────────────────┐
│  contextTop (overlay)   ← in-flight strokes, mine and peers' │
│                            raw 2D commands, repainted per rAF│
├──────────────────────────────────────────────────────────────┤
│  lower canvas (scene)   ← committed strokes as fabric.Path   │
│                            objects; changes only on add/remove│
└──────────────────────────────────────────────────────────────┘
```

**Committed strokes** become `fabric.Path` objects: hit-testable, transformed by
the viewport for free, and only touched when a stroke is added or removed.

**In-flight strokes** are painted directly onto Fabric's `contextTop` overlay.
Rebuilding a `Path` object per pointer sample would allocate and re-parse the
path data at ~60 Hz *per drawing user*. Painting raw 2D commands costs nothing —
and is exactly how Fabric's own brushes work.

```ts
private renderOverlay(): void {
  const ctx = this.canvas.contextTop;
  this.canvas.clearContext(ctx);
  if (this.live.size === 0) return;

  ctx.save();
  // Match the scene transform so overlay strokes line up with committed ones
  // at any zoom or pan offset.
  const [a, b, c, d, e, f] = this.canvas.viewportTransform;
  ctx.transform(a, b, c, d, e, f);

  for (const stroke of this.live.values()) {
    ctx.globalAlpha = stroke.opacity;
    ctx.globalCompositeOperation = stroke.tool === 'ERASER' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth   = stroke.brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    traceSmoothPath(ctx, stroke.points);
    ctx.stroke();
  }

  ctx.restore();
}
```

### One render loop

Rendering on each incoming event would repaint many times per frame for pixels
the display never shows. Everything is coalesced into a single `requestAnimationFrame`:

```ts
private startRenderLoop(): void {
  const tick = (): void => {
    if (this.disposed) return;

    this.flushPendingPoints();          // send batched points once per frame

    if (this.sceneDirty) {
      this.sceneDirty = false;
      this.canvas.renderAll();
      // A scene repaint wipes the shared overlay, so anything in flight has
      // to be redrawn on top of it.
      this.overlayDirty = this.live.size > 0;
    }

    if (this.overlayDirty) {
      this.overlayDirty = false;
      this.renderOverlay();
    }

    this.frameHandle = requestAnimationFrame(tick);
  };

  this.frameHandle = requestAnimationFrame(tick);
}
```

No matter how many peers are drawing, the canvas repaints **at most once per
frame**.

### Smoothing

Joining raw samples with straight lines produces visible faceting. Each sample
becomes the *control point* of a quadratic curve whose endpoints are the
midpoints of adjacent samples:

```ts
export const buildSmoothPath = (points: StrokePointData[]): string => {
  if (points.length === 0) return '';
  const [first] = points;

  // A tap with no movement must still leave a mark. A zero-length segment with
  // a round cap renders as a dot; an empty path renders as nothing.
  if (points.length === 1) return `M ${first.x} ${first.y} L ${first.x + 0.01} ${first.y}`;
  if (points.length === 2) return `M ${first.x} ${first.y} L ${points[1].x} ${points[1].y}`;

  let path = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const current = points[i], next = points[i + 1];
    path += ` Q ${current.x} ${current.y} ${(current.x + next.x) / 2} ${(current.y + next.y) / 2}`;
  }
  return path + ` L ${points.at(-1)!.x} ${points.at(-1)!.y}`;
};
```

C¹ continuous, no lookahead, one pass.

### Optimistic commit

The author's own stroke is promoted to a permanent object **immediately**,
without waiting for the server:

```ts
// Promote to a committed object rather than waiting for the server: the author
// must never see their own ink disappear and reappear. The id is
// client-generated, so the server's copy will reconcile silently.
const path = this.createPath(stroke.points, stroke);
if (path) {
  this.objects.set(strokeId, path);
  this.geometry.set(strokeId, stroke.points);
  this.canvas.add(path);
}
```

Client-generated stroke ids are what make this safe — the server's eventual copy
has the same id, so `addStroke` is idempotent and nothing is ever duplicated:

```ts
addStroke(stroke: SerializedStroke): void {
  if (this.disposed || this.objects.has(stroke.id)) return;   // idempotent
  // …
}
```

### Input sampling

A stationary pointer emits events at the device's polling rate. Those samples
would pile up hundreds of identical points into a stroke — inflating the payload
and making the smoothing curve wobble around a single spot:

```ts
export const shouldSamplePoint = (previous, next, minDistance = 1.4): boolean => {
  if (!previous) return true;
  return Math.hypot(next.x - previous.x, next.y - previous.y) >= minDistance;
};
```

### Touch gestures

Fabric maps the first touch to mouse events, which is what makes finger drawing
work. Multi-touch therefore has to be intercepted **before** Fabric turns a
second finger into a stray stroke:

```ts
element.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 2) return;

  // Abandon any stroke the first finger started — the user is gesturing, not
  // drawing, and leaving it live would commit a stray mark.
  if (this.activeStrokeId && this.activeStrokeId !== 'object-eraser') {
    this.live.delete(this.activeStrokeId);
    this.requestOverlayRender();
  }
  this.activeStrokeId = null;
  // … begin pinch/pan …
}, { passive: false });
```

---

## 8. State management on the client

### Five stores, split by update frequency

| Store | Holds | Persisted | Why separate |
|---|---|---|---|
| `user.store` | Identity, token, preferred name | ✅ localStorage | Survives refresh — owns your undo history |
| `socket.store` | Connection status, latency | ❌ | Flaps often; must not re-render the canvas |
| `room.store` | Room, participants, cursors | ❌ | Presence updates at pointer frequency |
| `canvas.store` | Sequence, counts, zoom, undo/redo availability | ❌ | UI chrome only |
| `toolbar.store` | Tool, colour, brush size | ✅ localStorage | Personal, stable preferences |

The split is about **update frequency**, not tidiness. A flapping connection
should re-render the status badge — not the participant list, and certainly not
the canvas.

### The stroke data is *not* in a store

This is the most important decision in the client architecture:

```ts
/**
 * Canvas *state*, not canvas *contents*.
 *
 * The strokes themselves never enter this store. They live in `CanvasEngine`,
 * an imperative Fabric.js scene, because putting them in React state would mean
 * a re-render for every point of every stroke from every user — tens of
 * thousands per minute on a busy board.
 */
```

React owns the chrome. The engine owns the canvas. They meet through a thin
store holding only counts, zoom level and button availability.

### The engine registry

The toolbar needs `zoomIn()`; the session hook needs `addStroke()`. Both sit in
different parts of the tree. Threading a mutable engine instance through props
would mean passing an object down five levels and re-rendering everything below
it whenever the canvas remounts:

```ts
// frontend/src/features/canvas/engine-registry.ts
let engine: CanvasEngine | null = null;
export const setCanvasEngine = (next: CanvasEngine | null): void => { engine = next; };
export const getCanvasEngine = (): CanvasEngine | null => engine;
```

Exactly one board is mounted at a time, so a single slot is sufficient. This is
the same approach already used for the socket client.

### Reading state without subscribing

Inside socket handlers and engine callbacks, state is read through `getState()`
rather than a hook:

```ts
getStyle: () => {
  const { tool, color, brushSize, opacity } = useToolbarStore.getState();
  return { tool, color, brushSize, opacity };
},
```

Subscribing would re-register every socket listener on each state change — and
re-registering during an active stroke would drop events.

### Cursor overlay

Cursors are DOM elements, not canvas drawings:

```tsx
<div style={{ transform: `translate3d(${cursor.left}px, ${cursor.top}px, 0)` }}>
```

They move continuously and would force a full canvas repaint on every peer's
every pointer move. As absolutely positioned elements they are composited by the
browser, leaving the canvas alone for actual ink.

Positions are recomputed on an animation frame (they depend on the viewport
transform, which changes during pan/zoom with no cursor event), with an equality
guard so an idle board does not re-render 60 times a second:

```tsx
setPositioned((previous) =>
  previous.length === next.length &&
  previous.every((item, i) =>
    item.userId === next[i].userId &&
    Math.abs(item.left - next[i].left) < 0.5 &&
    Math.abs(item.top - next[i].top) < 0.5)
    ? previous     // same reference → React bails out
    : next,
);
```

### Stale cursor sweeping

A client that crashes never sends "cursor hidden". Its pointer would sit frozen
on everyone's board forever, so anything not refreshed recently is dropped:

```ts
const timer = setInterval(() => useRoomStore.getState().pruneStaleCursors(), 5_000);
```

---

## 9. Identity and presence

### Anonymous but durable

The product is "open a link and draw", so identity is deliberately cheap: an
anonymous `User` row is created on first contact and its id is persisted in the
browser. That row is what makes per-user undo, stroke attribution and presence
colours work across reconnects and server restarts.

```ts
async resolveIdentity(input: { userId?, displayName?, color? }): Promise<User> {
  if (input.userId) {
    const existing = await this.repository.findById(input.userId);
    if (existing) { /* touch or update, return */ }
  }

  // An unknown or expired id transparently gets a new identity instead of an
  // error — a stale localStorage entry must never be a dead end for the user.
  return this.repository.create({ /* … */ });
}
```

### Why there is a token at all

This is **not** a login system — there are no passwords and no accounts. What
the token provides is a **tamper-proof identity**. Without it, a client could
claim any `userId` on `join-room` and draw, undo or erase as somebody else:

```ts
// backend/src/modules/socket/board.gateway.ts
private registerAuthMiddleware(): void {
  this.server.use((socket, next) => {
    const raw = socket.handshake.auth?.token ?? socket.handshake.headers?.authorization;
    const token = raw?.toLowerCase().startsWith('bearer ') ? raw.slice(7) : raw;
    const payload = this.authService.tryVerifyToken(token);

    socket.data = { ...(socket.data ?? {}), authUserId: payload?.sub ?? null } as SocketData;
    next();
  });
}
```

```ts
// A verified handshake identity always wins over a self-declared one.
userId: client.data.authUserId ?? dto.userId,
```

An invalid token is treated as *no token*, not as a rejection — the usual cause
is an expired session, and the right outcome there is a fresh anonymous identity
rather than a connection failure.

The algorithm is pinned on verification, because accepting whatever the token
declares is how `alg: none` and HS/RS confusion attacks get in:

```ts
verifyOptions: { issuer: 'drawboard', algorithms: ['HS256'] },
```

### Membership vs presence

These are **different things**, and conflating them causes ghost users:

* `RoomParticipant` exists → you are a *member*
* `isActive: true` → you hold a *live socket*

Only a socket join may set `isActive`. The REST endpoint registers membership
and leaves presence untouched — otherwise a client that called
`POST /rooms/:id/join` and never opened a socket would sit in the participant
list forever with nothing to ever remove it:

```ts
const activating = socketId !== null;

return (tx ?? this.prisma).roomParticipant.upsert({
  where:  { roomId_userId: { roomId, userId } },
  create: { roomId, userId, role, socketId, isActive: activating },
  update: activating ? { isActive: true, socketId, leftAt: null } : {},
  include: { user: true },
});
```

### Multiple tabs, one identity

One identity can hold several sockets — a second browser tab is the everyday
case. The membership row tracks a single `socketId`, so when the owning socket
disconnects while others remain, ownership must **move to a survivor**.

Without this, closing one tab marks you offline while you are still connected,
and you vanish from everyone's presence list:

```ts
const survivor = await this.findSurvivingSocket(roomId, userId, client.id);

if (survivor) {
  await this.roomService.reassignSocket(roomId, userId, survivor);
} else {
  await this.roomService.releaseSocket(client.id);
  client.to(roomId).emit(ServerEvent.USER_LEFT, { /* … */ });
}
```

Presence counts distinct **users**, not sockets, so one person with two tabs is
one participant — matching what the presence list shows:

```ts
private async countActiveParticipants(roomId: string): Promise<number> {
  const sockets = await this.server.in(roomId).fetchSockets();
  const userIds = new Set<string>();
  for (const socket of sockets) {
    const data = socket.data as SocketData | undefined;
    if (data?.userId) userIds.add(data.userId);
  }
  return userIds.size;
}
```

`fetchSockets()` is adapter-aware: with the Redis adapter it returns sockets held
by sibling replicas too.

### Crash recovery

If the process dies, participant rows are left `isActive: true` with socket ids
that no longer exist anywhere. `deactivateAll()` clears them at boot, preventing
ghost users lingering in every room.

### Cursor write throttling

Cursors move at pointer frequency (~60 Hz per user). Broadcasting all of that is
fine — one in-memory fan-out. *Persisting* all of it would mean thousands of
writes per second for data nobody reads except on rejoin:

```ts
shouldPersistCursor(roomId: string, userId: string): boolean {
  const key = `${roomId}:${userId}`;
  const now = Date.now();
  const last = this.lastCursorPersistAt.get(key) ?? 0;
  if (now - last < CURSOR_PERSIST_INTERVAL_MS) return false;   // 3 s
  this.lastCursorPersistAt.set(key, now);
  return true;
}
```

A *leading-edge* throttle, so a user who moves once and stops is still recorded.

---

## 10. Room lifecycle and cleanup

### Room codes

Codes are the product's entire distribution mechanism and the only thing
standing between a stranger and a board:

```ts
export const generateRoomCode = (length = 6): string => {
  const size = Math.min(8, Math.max(6, Math.trunc(length)));
  let code = '';
  for (let i = 0; i < size; i += 1) {
    code += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return code;
};
```

* `randomInt` from `node:crypto`, not `Math.random` — a predictable PRNG would
  make codes enumerable.
* The alphabet excludes `I`, `O`, `0` and `1`, so codes survive being read aloud
  or typed from a screenshot.

### Collision handling

Codes are generated optimistically and validated by the database's unique index,
not by a pre-flight `SELECT`:

```ts
for (let attempt = 0; attempt < ROOM_CODE_MAX_ATTEMPTS; attempt += 1) {
  // Widen the code as collisions accumulate.
  const length = this.config.room.codeLength + (attempt >= 4 ? 2 : 0);
  const code = generateRoomCode(length);

  try {
    return await this.roomRepository.create({ ...data, code });
  } catch (error) {
    const isCollision = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
    if (!isCollision) throw error;
  }
}
throw new RoomCodeGenerationException(ROOM_CODE_MAX_ATTEMPTS);
```

A check-then-insert has a race window where two requests both see the code as
free. Catching `P2002` is the only collision check that is correct under
concurrency.

### Cleanup

A drawing board is ephemeral. Once nobody has touched it for
`ROOM_EXPIRATION_MINUTES` it is dead weight — rows nobody will read, holding a
join code out of circulation.

```ts
private async deleteRoomCascade(roomId: string) {
  return this.prisma.transaction(async (tx) => {
    const strokes      = await tx.stroke.deleteMany({ where: { roomId } });
    const snapshots    = await tx.roomSnapshot.deleteMany({ where: { roomId } });
    const participants = await tx.roomParticipant.deleteMany({ where: { roomId } });
    await tx.room.delete({ where: { id: roomId } });
    return { participants: participants.count, strokes: strokes.count, snapshots: snapshots.count };
  });
}
```

Two properties matter:

* **Transactional** — a failure halfway through can never leave a joinable room
  whose contents are gone.
* **Per-room, not one big statement** — one room failing (a lock timeout, say)
  must not abort the whole sweep.

Children are deleted explicitly even though the schema declares
`ON DELETE CASCADE`: the counts are needed for the report, and deleting the
largest child table first keeps the final `DELETE FROM rooms` from taking a long
cascade lock.

### Configurable schedules

`@Cron('…')` cannot honour configuration — decorator arguments are evaluated
when the class is defined, long before config is loaded. So the job registers
itself at runtime:

```ts
onModuleInit(): void {
  if (this.config.isTest) return;

  const job = CronJob.from({
    cronTime: this.config.room.cleanupCron,
    onTick: () => { void this.runCleanup().catch(/* … */); },
  });

  this.schedulerRegistry.addCronJob(JOB_NAME, job as never);
  job.start();
}
```

Overlapping ticks are guarded, so a slow sweep cannot double-delete:

```ts
if (this.running) {
  this.logger.warn('cleanup already in progress, skipping tick');
  return this.lastReport ?? this.emptyReport();
}
```

### Telling connected clients

The scheduler cannot call the gateway — the gateway already depends on the room
module, and injecting it back would close the loop. Instead the domain announces
*what happened*:

```ts
this.eventBus.emit('room.closed', { roomId: room.id, reason: 'expired' });
```

```ts
// The transport decides what to do about it.
this.eventBus.on('room.closed').subscribe(({ roomId, reason }) => {
  this.server.to(roomId).emit(ServerEvent.ROOM_CLOSED, { roomId, reason });
  this.server.in(roomId).socketsLeave(roomId);
});
```

The domain never learns that WebSockets exist.

---

## 11. Validation, errors and security

### Every payload is validated

REST and WebSocket both run `class-validator` with `whitelist` and
`forbidNonWhitelisted`. A socket payload is completely untrusted input, and
silently accepting unknown keys is how mass-assignment bugs happen.

```ts
@Injectable()
export class WsValidationPipe extends ValidationPipe {
  constructor() {
    super({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      exceptionFactory: (errors) => new WsException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid socket payload',
        details: flattenValidationErrors(errors),
      }),
    });
  }
}
```

Numeric bounds are not cosmetic:

```ts
@IsNumber({ allowNaN: false, allowInfinity: false })
@Min(-1_000_000) @Max(1_000_000)
x!: number;
```

Without them a client could submit `Infinity`, which would poison every stroke
bounding box in the room and break viewport culling for everyone.

Array sizes are bounded at the DTO layer so a hostile client cannot force an
unbounded allocation *before* any business logic runs:

```ts
@ArrayMinSize(1) @ArrayMaxSize(512)
points!: PointDto[];
```

### The server never trusts a `roomId`

Every drawing payload carries a `roomId`, but that value is client-supplied.
Without a guard, any connected socket could emit `clear-board` for a room it
never joined:

```ts
@Injectable()
export class WsInRoomGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const client = context.switchToWs().getClient<Socket>();
    const data = client.data as SocketData | undefined;

    if (!data?.userId || !data.roomId) {
      throw new WsException({ code: 'NOT_IN_ROOM', message: 'You must join a room first' });
    }

    const payload = context.switchToWs().getData<{ roomId?: string }>();
    if (payload?.roomId && payload.roomId !== data.roomId) {
      throw new WsException({ code: 'ROOM_MISMATCH', message: 'You are not a participant of that room' });
    }
    return true;
  }
}
```

`socket.data.roomId` is only ever written by the gateway after a successful
`join-room`. Attribution likewise always uses the server's copy of the identity,
never a `userId` from the wire.

### A socket error never kills the connection

A throw inside a handler must not take the connection down — the client would
reconnect, re-sync, and the board would visibly flicker:

```ts
@Catch()
export class WsExceptionFilter extends BaseWsExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    const client = host.switchToWs().getClient<Socket>();
    const { statusCode, code, message, details } = this.normalize(exception);

    try {
      client?.emit(ServerEvent.EXCEPTION, { event, statusCode, code, message, details, timestamp });
    } catch {
      /* connection already gone — nothing to report to */
    }
  }
}
```

Errors are delivered to the offending socket only, and the connection stays open.

### WebSocket rate limiting

`@nestjs/throttler` is HTTP-oriented and its fixed window is wrong for drawing
traffic anyway: a fast stroke legitimately emits ~60 frames per second, then the
socket goes quiet. A token bucket absorbs those bursts while still capping
sustained throughput:

```ts
const capacity = ratePerSecond * 2;     // allow a one-second burst
const elapsedSeconds = (now - bucket.lastRefillAt) / 1000;
bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSeconds * ratePerSecond);

if (bucket.tokens < 1) {
  throw new WsException({ code: 'RATE_LIMIT_EXCEEDED', message: `Limit is ${ratePerSecond}/s` });
}
bucket.tokens -= 1;
```

State is per-process by design — a socket is pinned to one node for its lifetime,
so there is nothing to share across the cluster.

### Uniform error envelope

Every REST error leaves the API in the same shape, so the client has exactly one
error branch to write. Prisma's low-level errors are translated rather than
leaking as opaque 500s:

```ts
switch (error.code) {
  case 'P2002': return { status: 409, code: 'UNIQUE_CONSTRAINT_VIOLATION', /* … */ };
  case 'P2003': return { status: 400, code: 'FOREIGN_KEY_VIOLATION',       /* … */ };
  case 'P2025': return { status: 404, code: 'RECORD_NOT_FOUND',            /* … */ };
  case 'P2034': return { status: 409, code: 'TRANSACTION_CONFLICT',        /* … */ };
}
```

Note `meta` — which can contain column values — never reaches the client.

### Passwords

Optional room passphrases use `scrypt` from the Node standard library, so the
image needs no native build toolchain — a real consideration for a small Alpine
container. Verification is constant-time:

```ts
export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== KEY_LENGTH) return false;

  const derived = await scrypt(password, Buffer.from(saltHex, 'hex'), KEY_LENGTH);
  return timingSafeEqual(derived, expected);
};
```

### Fail-fast configuration

The process refuses to boot on a broken environment. A missing `DATABASE_URL`
should be a startup error, not a 500 on the first request:

```ts
JWT_SECRET: Joi.string().min(16).required().when('NODE_ENV', {
  is: 'production',
  then: Joi.string().min(32).invalid('change-me-in-production-please-use-32-chars-minimum'),
}),
```

---

## 12. Performance engineering

A summary of every optimisation and the specific problem it solves:

| Technique | Where | Problem solved |
|---|---|---|
| Point batching per rAF | `flushPendingPoints()` | 60 emits/s → ~1 batched emit/frame |
| Distance-based sampling | `shouldSamplePoint` | Stationary pointer piling up duplicate points |
| RDP simplification | `simplifyPoints` | 50–70% fewer stored points, no visible change |
| 2-decimal rounding | `flattenPoints` | ~40% smaller payloads |
| Flat point arrays | `Stroke.points` | ~3× smaller than object arrays in JSONB |
| Single rAF loop | `startRenderLoop` | One repaint per frame regardless of event volume |
| Overlay for in-flight ink | `renderOverlay` | No object churn during a stroke |
| Optimistic commit | `handlePointerUp` | Zero perceived latency for the author |
| Strokes outside React | `CanvasEngine` | Avoids tens of thousands of reconciliations |
| Narrow store selectors | Toolbar, badges | A stroke does not re-render the palette |
| DOM cursors | `CursorOverlay` | Cursor motion never repaints the canvas |
| Cursor write throttle | `PresenceService` | Thousands of writes/s → one per 3 s |
| Snapshots | `SnapshotService` | Join cost flat instead of linear in history |
| `perMessageDeflate: false` | Redis adapter | Frames are small; compression costs more than it saves |
| `objectCaching: true` | `fabric.Path` | Committed strokes render from a cached bitmap |
| `skipTargetFind: true` | Fabric canvas | No per-object hit test on every mouse move |
| Persist on `draw-end` only | Gateway | 60 writes/s/user → 1 write per stroke |

### RDP simplification

Pointer devices emit far more samples than a stroke needs. Simplifying before
persisting typically removes 50–70% of points with no visible difference:

```ts
export const simplifyPoints = (points: StrokePointData[], epsilon = 0.6): StrokePointData[] => {
  if (points.length <= 2 || epsilon <= 0) return points;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  // Iterative — a recursive implementation blows the stack on long strokes.
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    // … find the point furthest from the chord, keep it if beyond epsilon …
  }
  // …
};
```

Simplification runs **before** the point-count clamp, deliberately:

```ts
// Simplify first, then clamp: simplification usually brings a long stroke
// under the limit on its own, so truncating first would throw away detail
// that did not need to be lost.
const simplified = simplifyPoints(dto.points);
const points = simplified.slice(0, maxPointsPerStroke);
```

---

## 13. Scaling out

A single Node process holds its Socket.IO rooms in memory. A second replica
would never see the first replica's broadcasts — two users on the same board
would simply not see each other.

```ts
async connectToRedis(): Promise<boolean> {
  const url = this.config.redis.url;
  if (!url) {
    logger.log('REDIS_URL not set — using the in-memory adapter (single node)');
    return false;
  }

  // Two connections are required, not one: a Redis client in subscribe mode
  // cannot issue publish commands.
  const pubClient = new Redis(url, options);
  const subClient = pubClient.duplicate();

  try {
    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.adapterConstructor = createAdapter(pubClient, subClient, { key: 'drawboard' });
    return true;
  } catch (error) {
    // Degrade instead of refusing to boot: a single node with no fan-out is
    // still a working application, and a hard failure here would turn a Redis
    // outage into a total outage.
    await this.disconnect();
    return false;
  }
}
```

### What is and is not shared

| State | Scope | Why that is correct |
|---|---|---|
| Rooms, strokes, participants | PostgreSQL | System of record |
| Socket.IO room broadcasts | Redis | Must reach every replica |
| `ActiveStrokeRegistry` | Per-process | A socket lives on one node; the node that saw `draw-start` sees the disconnect |
| WS rate-limit buckets | Per-process | Same reasoning |
| Cursor throttle timers | Per-process | Purely an optimisation |

### Deployment requirements

* **Sticky sessions** if long-polling is enabled (the WebSocket transport does
  not need them, but the polling fallback does).
* **Proxy idle timeout > 25 s** — the Socket.IO ping timeout. A shorter timeout
  silently kills healthy connections.
* WebSocket upgrade headers forwarded.

---

## 14. Observability

### Structured logging

Winston, with human-readable colour output in development and JSON on stdout in
production so a log shipper can parse it:

```ts
format: isProduction
  ? winston.format.combine(timestamp(), errors({ stack: true }), json())
  : winston.format.combine(timestamp({ format: 'HH:mm:ss.SSS' }), errors({ stack: true }),
      ms(), nestLike(SERVICE_NAME, { colors: true, prettyPrint: true })),
```

Logged events: connections, disconnections, room creation and deletion, joins and
leaves, stroke persistence, snapshots, cleanup sweeps, slow queries, slow
requests, and every error with a stack.

### Correlation ids

Every request gets an `x-request-id`, preserved if an upstream gateway already
set one, and echoed in the response header, every log line and every error body:

```ts
const incoming = req.headers[REQUEST_ID_HEADER];
const requestId = typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
req.headers[REQUEST_ID_HEADER] = requestId;
res.setHeader(REQUEST_ID_HEADER, requestId);
```

This is what makes "find me this user's failed request" tractable in production.

### Latency, not just events

Durations are logged rather than only "request received" — latency is the metric
that tells you a board is degrading:

```ts
if (durationMs > SLOW_REQUEST_THRESHOLD_MS) {
  this.logger.warn(`slow request ${base.method} ${base.path}`, meta);
}
```

The same applies to database queries (`SLOW_QUERY_THRESHOLD_MS = 300`) and to the
health probe, which reports response time alongside up/down — a database
answering in 900 ms is technically "up" while the application is already
unusable.

### Three health probes

Orchestrators ask three different questions:

| Endpoint | Checks | Consumer |
|---|---|---|
| `/health/live` | Nothing external | Orchestrator restart policy |
| `/health/ready` | Database | Load balancer |
| `/health` | Database + memory | Humans, dashboards |

A database blip must not get a perfectly healthy container killed — hence
`/health/live` touching no dependency. All three skip rate limiting; throttling a
liveness probe is how a busy service gets restarted.

### Graceful shutdown

```ts
app.enableShutdownHooks();

const shutdown = async (signal: string): Promise<void> => {
  await redisAdapter.disconnect();
  await app.close();          // runs onModuleDestroy: Prisma drains its pool
  process.exit(0);
};
```

The container runs under `tini` so `SIGTERM` actually reaches Node — without an
init process, PID 1 does not forward signals and these hooks never run.

---

## 15. Testing strategy

All tests live in `backend/test/`, mirroring the source layout, and import
through the `@app/*` alias so they stay stable regardless of nesting.

```
backend/test/
├── common/utils/          # pure functions — geometry, room codes
├── modules/room/          # RoomService with mocked repositories
├── modules/drawing/       # undo/redo, snapshots, limits
├── modules/socket/        # BoardGateway with a fake socket
└── e2e/                   # HTTP + socket integration
```

### What is worth testing

Tests target **behaviour and invariants**, not implementation details:

```ts
it('only ever looks at strokes belonging to the caller', async () => {
  strokeRepository.findLatestVisibleByUser.mockResolvedValue(buildStroke());
  await service.undo(ROOM_ID, USER_ID);

  // The scoping that stops one collaborator reverting another's work.
  expect(strokeRepository.findLatestVisibleByUser).toHaveBeenCalledWith(
    ROOM_ID, USER_ID, expect.anything(),
  );
});
```

```ts
it('retries with a fresh code when the unique index rejects one', async () => {
  roomRepository.create
    .mockRejectedValueOnce(collision)
    .mockRejectedValueOnce(collision)
    .mockResolvedValue(buildRoom());

  await service.create({ name: 'Test board' });

  // Each attempt must use a *different* code, or the retry is pointless.
  const codes = roomRepository.create.mock.calls.map((call) => call[0].code);
  expect(new Set(codes).size).toBe(3);
});
```

Transaction bodies are executed against stub clients so the logic inside them is
genuinely exercised rather than mocked away at the boundary:

```ts
transaction: jest.fn(async (handler) => handler({
  stroke:          { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
  roomSnapshot:    { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
  roomParticipant: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
  room:            { delete: jest.fn().mockResolvedValue({}) },
})),
```

The gateway tests use a hand-rolled socket that records everything emitted,
which makes assertions about *who* received *what* straightforward:

```ts
it('broadcasts undo to the whole room, including the author', async () => {
  await gateway.handleUndo(socket as never, { roomId: ROOM_ID } as never);

  // Sent via `server.to` (everyone) rather than `client.to` (peers only):
  // the server chooses which stroke was undone, so the author must follow.
  expect(serverBroadcast).toContainEqual({
    room: ROOM_ID, event: ServerEvent.UNDO,
    payload: { roomId: ROOM_ID, userId: USER_ID, strokeId: STROKE_ID },
  });
});
```

```bash
npm test                 # unit + service + gateway
npm run test:cov         # with coverage
npm run test:e2e         # integration — needs PostgreSQL running
```

---

## 16. Extending the system

### Adding a drawing tool

1. **Contract** — add the name to `DRAWING_TOOLS` in
   `backend/src/shared/types/drawing.types.ts`.
2. **Schema** — add the value to `enum DrawingTool`, then `prisma migrate dev`.
3. **DTO** — add it to `DrawingToolDto`.
4. **Sync** — `npm run sync:contract`.
5. **Render** — handle it in `CanvasEngine.createPath` and `renderOverlay`.
6. **UI** — add an entry to `TOOLS` in `toolbar.tsx`.

No changes are needed in the gateway, the services or the repositories: a tool
is a style attribute, and the pipeline is tool-agnostic by construction.

### Adding a socket event

1. Add the name to `ClientEvent` / `ServerEvent`.
2. Add the payload interface and register it in `ClientToServerEvents` /
   `ServerToClientEvents`.
3. Write a DTO with `class-validator` decorators.
4. Add **one handler method** to `BoardGateway` — validate, delegate, broadcast.
5. Put the actual behaviour in a service.
6. Add the event to the table in `swagger.ts` and register the DTO in
   `WEBSOCKET_MODELS`.
7. `npm run sync:contract`, then handle it in `use-board-session.ts`.

### Adding a REST endpoint

Controller → service → repository, in that order, with the entity projection
kept separate from the Prisma model so nothing leaks by accident. Use
`@ApiEnvelopeResponse(Entity)` so Swagger documents the real envelope rather
than the bare DTO.

### Things deliberately left out

| Not built | Why | How you would add it |
|---|---|---|
| Shapes, text, images | Scope — the brief is freehand drawing | New tools + a discriminated stroke payload |
| Operational transform / CRDT | Unnecessary: strokes are append-only and never conflict | Only needed if strokes became editable after commit |
| Real accounts | Product is "open a link and draw" | `User.isAnonymous` and `email` are already modelled |
| Export to PNG/SVG | Not required | Trivial from stored vectors — `canvas.toSVG()` or a headless render |
| Per-stroke permissions | No use case yet | `ParticipantRole` already exists (`VIEWER` is unused) |

### Why no CRDT

A common question for collaborative editors. It is not needed here because
**strokes are immutable and append-only**. Two users drawing simultaneously do
not conflict — both strokes exist, ordered by the server's sequence counter. The
only mutations are soft deletes, which are idempotent and user-scoped.

A CRDT becomes necessary when concurrent edits to the *same* object must merge —
for example if strokes could be moved or reshaped after being committed. At that
point the right move would be to keep this transport and introduce per-object
versioning, rather than replacing the model wholesale.
