# =============================================================================
# DrawBoard client — multi-stage build
#
# Uses Next.js `output: 'standalone'`, which traces the module graph and emits a
# server bundle containing only what is actually imported. The runtime image
# therefore carries no `node_modules` tree of its own (~40 MB rather than
# ~400 MB).
# =============================================================================

# -----------------------------------------------------------------------------
# 1. deps
# -----------------------------------------------------------------------------
FROM node:22-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

# -----------------------------------------------------------------------------
# 2. build
# -----------------------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

# NEXT_PUBLIC_* values are inlined into the client bundle at build time, so they
# must be present here as build args. Supplying them only as runtime env would
# ship a bundle still pointing at the development defaults.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
ARG NEXT_PUBLIC_SOCKET_URL=http://localhost:4000

ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_SOCKET_URL=$NEXT_PUBLIC_SOCKET_URL \
    NEXT_TELEMETRY_DISABLED=1

# Switches next.config.ts to `output: 'standalone'`, which the runtime stage
# copies. Without it there is no `.next/standalone` directory to copy.
ENV DOCKER_BUILD=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

# -----------------------------------------------------------------------------
# 3. development
# -----------------------------------------------------------------------------
FROM node:22-alpine AS development

WORKDIR /app

RUN apk add --no-cache tini

ENV NODE_ENV=development \
    NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

EXPOSE 3000

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["npm", "run", "dev"]

# -----------------------------------------------------------------------------
# 4. production
#
# MUST REMAIN THE LAST STAGE — see the note in backend/Dockerfile. A build with
# no `--target` takes the last stage, and shipping the dev server to production
# is both slow and unstable.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS production

WORKDIR /app

RUN apk add --no-cache tini

ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1

# `standalone` excludes `public` and the static chunks; both must be copied in
# alongside it or the app serves HTML with no CSS or JavaScript.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static     ./.next/static

USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
