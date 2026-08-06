# Deploying DrawBoard

## The one thing to understand first

**Vercel can host the frontend. It cannot host the backend.**

This is not a configuration problem — it is architectural. Vercel Functions are
*request-scoped*: they spin up to handle a request and are torn down afterwards.
DrawBoard's backend needs the opposite of that:

| The backend needs | Vercel Functions provide | Consequence |
|---|---|---|
| A long-lived **WebSocket server** | Request/response only; no WS server support | The entire canvas transport would not work |
| **In-process cron** (`@nestjs/schedule`) | No always-on process | Rooms would never be cleaned up, snapshots never taken |
| **In-memory state** (`ActiveStrokeRegistry`, presence, rate-limit buckets) | Ephemeral, per-invocation instances | Abandoned strokes would never be cancelled; throttling would reset constantly |
| A **connection pool** held open | New connection per cold start | Postgres connection exhaustion |

So the deployment shape is:

```
        ┌──────────────────────┐
        │   Vercel (frontend)  │   Next.js — static + SSR, global CDN
        │  your-app.vercel.app │
        └───────────┬──────────┘
                    │  HTTPS  +  WSS
                    ▼
        ┌──────────────────────┐
        │  Render / Railway /  │   NestJS + Socket.IO — persistent Node process
        │  Fly.io  (backend)   │
        └─────┬──────────┬─────┘
              ▼          ▼
        ┌──────────┐  ┌────────┐
        │ Postgres │  │ Redis  │   Neon / Supabase / managed
        └──────────┘  └────────┘
```

---

## Part 1 — Backend (do this first)

The frontend bakes the backend URL into its bundle at build time, so the
backend must exist before you deploy the frontend.

Any host that runs a persistent container works. `render.yaml` in the repository
root is a ready-made blueprint.

### Option A — Render (blueprint, easiest)

1. Push the repository to GitHub.
2. **render.com → New → Blueprint**, select the repo.
3. Render reads `render.yaml` and provisions the API, Postgres and Redis.
4. Set the one variable marked `sync: false`:
   - `CLIENT_URL` → your Vercel URL, e.g. `https://drawboard.vercel.app`
     (you will not have this until Part 2 — set a placeholder, then come back)
5. Deploy. Note the service URL, e.g. `https://drawboard-api.onrender.com`.

Migrations run automatically on start (`prisma migrate deploy` is the container
command).

### Option B — Railway

```bash
railway init
railway add --database postgres
railway add --database redis
railway up
```

Set the root directory to `backend`, then the variables:

```
NODE_ENV=production
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}
JWT_SECRET=<32+ random chars>
CLIENT_URL=https://your-app.vercel.app
SWAGGER_ENABLED=false
LOG_LEVEL=info
```

### Option C — Fly.io

```bash
cd backend
fly launch --no-deploy          # generates fly.toml
fly postgres create && fly postgres attach <db-name>
fly redis create
fly secrets set JWT_SECRET="$(openssl rand -base64 32)" \
               CLIENT_URL="https://your-app.vercel.app"
fly deploy
```

Fly supports WebSockets natively and needs no extra configuration for them.

### Verify before moving on

```bash
curl https://your-api.onrender.com/health
# {"status":"ok","info":{"database":{"status":"up",...

curl -X POST https://your-api.onrender.com/api/v1/rooms \
  -H 'content-type: application/json' -d '{"name":"deploy check"}'
# {"success":true,"data":{"code":"AB12CD",...
```

If `/health` reports the database as down, `DATABASE_URL` is wrong or the
database is not reachable from the service.

---

## Part 2 — Frontend on Vercel

### Via the dashboard

1. **vercel.com → Add New → Project**, import the repository.
2. **Root Directory → `frontend`.** This is the step people miss; without it
   Vercel tries to build the repository root and fails.
3. Framework preset: **Next.js** (detected automatically).
4. Add environment variables — for **all** environments:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_API_URL` | `https://your-api.onrender.com/api/v1` |
   | `NEXT_PUBLIC_SOCKET_URL` | `https://your-api.onrender.com` |

   Note the difference: the API URL **includes** `/api/v1`; the socket URL is
   the **bare origin** — the client appends the `/board` namespace itself.

5. **Deploy.**

### Via the CLI

```bash
cd frontend
vercel link
vercel env add NEXT_PUBLIC_API_URL production
vercel env add NEXT_PUBLIC_SOCKET_URL production
vercel --prod
```

### Then close the loop

Go back to the backend host and set `CLIENT_URL` to the Vercel origin:

```
CLIENT_URL=https://drawboard.vercel.app
```

Restart the backend. Without this, every request is blocked by CORS and the
Socket.IO handshake is rejected.

---

## The two mistakes that account for most failed deploys

### 1. `NEXT_PUBLIC_*` is baked in at build time

These are **not** read at runtime. Next.js substitutes them into the JavaScript
bundle during `next build`.

```ts
// This is what the bundler replaces — it must be a complete literal.
const rawApiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';
```

So changing the backend URL in Vercel's dashboard does nothing until you
**redeploy**. If the deployed app is still calling `localhost:4000`, this is why.

```bash
vercel --prod --force     # rebuild with the current env vars
```

### 2. Preview deployments have different URLs

Every Vercel preview gets a unique origin
(`drawboard-git-feature-you.vercel.app`). Your backend's `CLIENT_URL` will not
match, so previews break with CORS errors.

`CLIENT_URL` accepts a comma-separated list:

```
CLIENT_URL=https://drawboard.vercel.app,https://drawboard-git-dev-you.vercel.app
```

The config already splits and trims it:

```ts
const toList = (value: string | undefined, fallback: string[]): string[] => {
  if (!value) return fallback;
  const items = value.split(',').map((item) => item.trim()).filter(Boolean);
  return items.length > 0 ? items : fallback;
};
```

For many rotating previews, either add a wildcard-aware origin check in
`main.ts`, or simply accept that previews point at a staging backend.

---

## "JavaScript heap out of memory" / "No open ports detected"

If your deploy log opens with this:

```
> nest start --watch
[12:44:24 PM] Starting compilation in watch mode...
==> No open ports detected, continuing to scan...
FATAL ERROR: Ineffective mark-compacts near heap limit — JavaScript heap out of memory
==> Exited with status 134
```

…the platform built the **development** stage of the Dockerfile, not production.

`docker build` with no `--target` builds whichever stage comes **last**, and
several hosts — Render blueprints among them — give you no way to choose one.
The dev stage runs `nest start --watch`, which keeps the TypeScript compiler
resident and recompiles in-process; on a 512 MB instance that exhausts the heap
before the server ever binds a port, which is also why the port scan fails.

**This repository is already arranged so the default target is correct**:
`production` is the last stage in both Dockerfiles, and both carry a comment
saying it must stay that way. If you reorder them, this breaks again.

Verify any image before trusting it:

```bash
docker build -t check ./backend          # deliberately no --target
docker inspect --format='{{json .Config.Cmd}}' check
# ["sh","-c","npx prisma migrate deploy && node dist/main.js"]   ← correct
# ["npm","run","start:dev"]                                      ← wrong stage
```

For reference, the production image idles at roughly **140 MB of 512 MB**, so
memory is not tight once the right stage is running.

## "P1001: Can't reach database server at `localhost:5433`"

```
Datasource "db": PostgreSQL database "drawboard" at "localhost:5433"
Error: P1001: Can't reach database server at `localhost:5433`
==> Exited with status 1
```

`DATABASE_URL` is still your **local** value. Inside a container `localhost` is
that container — there is no database there, and it can never reach the one on
your laptop.

`prisma.config.ts` now catches this before Prisma does and says so plainly:

```
DATABASE_URL points at localhost but NODE_ENV=production.
A deployed container cannot reach your machine's database.
Use the platform's internal connection string instead — on Render that is
the "Internal Database URL" of the managed Postgres instance.
```

### The fix on Render

1. **Dashboard → your Postgres instance → Connections.**
2. Copy the **Internal Database URL** — *not* the external one. The internal
   address resolves only between services in the same region and needs no SSL
   round trip, so it is both faster and the one that works from your API.
3. **Dashboard → drawboard-api → Environment**, set `DATABASE_URL` to it.
4. Save. Render redeploys automatically.

If you deployed via `render.yaml`, this is wired for you and should never have
been wrong:

```yaml
- key: DATABASE_URL
  fromDatabase:
    name: drawboard-postgres
    property: connectionString
```

Seeing the local value instead means the service was created **manually** rather
than from the blueprint. Either set the variable by hand as above, or delete the
service and re-create it via **New → Blueprint** so the wiring is declarative.

### On other platforms

| Platform | Use |
|---|---|
| Railway | `${{Postgres.DATABASE_URL}}` — a reference, not a pasted string |
| Fly.io | `fly postgres attach <db>` sets `DATABASE_URL` for you |
| Neon / Supabase | The **pooled** connection string, with `?sslmode=require` |

### Sanity check before redeploying

The URL host should be a service name or managed hostname — never `localhost`:

```
✅ postgresql://user:pass@dpg-abc123-a.oregon-postgres.render.com/drawboard
✅ postgresql://user:pass@drawboard-postgres:5432/drawboard        (compose)
❌ postgresql://drawboard:drawboard@localhost:5433/drawboard       (your laptop)
```

## Other things that will bite you

### Free tiers sleep

Render's free tier idles a service after ~15 minutes. The first request then
takes 30–60 seconds, and **WebSocket connections drop when it sleeps**. For
anything people actually use, take the paid tier or use Fly.io, which does not
idle by default.

### Serverless Postgres needs pooling

If you use Neon or Supabase, use their **pooled** connection string for
`DATABASE_URL`. The direct string opens a connection per client and will exhaust
the limit. The adapter is already pool-aware:

```ts
adapter: new PrismaPg({
  connectionString: config.database.url,
  max: DATABASE_POOL_SIZE,          // 10
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
}),
```

With Neon's pooler, drop `max` to 5 or so and let the pooler do the multiplexing.

### Proxy idle timeouts

Socket.IO pings every 20 s with a 25 s timeout. Any proxy in front of the
backend must allow **more than 25 seconds** of idle time, or it will silently
kill healthy connections and clients will reconnect in a loop. Most managed
hosts default to 60 s+, which is fine.

### Redis is optional — until you scale

One backend instance does not need Redis. The moment you run two, you do: each
process keeps its Socket.IO rooms in memory, so without the Redis adapter two
users on the same board on different replicas simply will not see each other.

Confirm it took effect in the logs:

```
Socket.IO Redis adapter connected — horizontal scaling enabled
```

### HTTPS ⇒ WSS

If the frontend is on `https://` (Vercel always is), the socket URL must also be
`https://` — the client upgrades to `wss://` itself. An `http://` socket URL from
an HTTPS page is blocked as mixed content.

---

## Deployment checklist

**Backend**
- [ ] `JWT_SECRET` ≥ 32 random characters (boot fails on the default)
- [ ] `DATABASE_URL` set, pooled if serverless Postgres
- [ ] `CLIENT_URL` matches the Vercel origin exactly, including `https://`
- [ ] `REDIS_URL` set if more than one replica
- [ ] `SWAGGER_ENABLED=false` for a public API
- [ ] `LOG_LEVEL=info`
- [ ] `/health/ready` wired to the platform health check
- [ ] Migrations applied (automatic via the container command)

**Frontend**
- [ ] Root directory set to `frontend`
- [ ] `NEXT_PUBLIC_API_URL` ends in `/api/v1`
- [ ] `NEXT_PUBLIC_SOCKET_URL` is the bare origin, no `/board`
- [ ] Both are `https://`
- [ ] Redeployed **after** setting them

**Verify**
- [ ] `curl https://api/health` → `"status":"ok"`
- [ ] Landing page loads
- [ ] Creating a board returns a code
- [ ] Badge shows **Live** with a latency figure
- [ ] Two browsers on the same code see each other's strokes

---

## Self-hosting instead

If you would rather not split the stack, `docker compose up -d --build` runs all
four services on one host — see the README. That is the simpler path for a VPS,
and the only difference is that you lose Vercel's CDN for the frontend.
