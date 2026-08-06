# =============================================================================
# DrawBoard API — multi-stage build
#
# Staged so the production image contains only runtime artefacts: no compiler,
# no dev dependencies, no source. That is both smaller (~180 MB vs ~1.1 GB) and
# a materially smaller attack surface.
# =============================================================================

# -----------------------------------------------------------------------------
# 1. deps — production dependencies only
# -----------------------------------------------------------------------------
FROM node:22-alpine AS deps

WORKDIR /app

# `openssl` is required by Prisma's query engine on Alpine.
RUN apk add --no-cache openssl

# Copy manifests before source: this layer is cached and only invalidated when
# dependencies actually change, not on every code edit.
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json ./

RUN npm ci --omit=dev --ignore-scripts \
    && npx prisma generate \
    && npm cache clean --force

# -----------------------------------------------------------------------------
# 2. build — full toolchain, compiles TypeScript
# -----------------------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

RUN apk add --no-cache openssl

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json ./
RUN npx prisma generate

COPY tsconfig*.json nest-cli.json ./
COPY src ./src

RUN npm run build

# -----------------------------------------------------------------------------
# 3. development — hot reload, full toolchain
# -----------------------------------------------------------------------------
FROM node:22-alpine AS development

WORKDIR /app

RUN apk add --no-cache openssl tini

ENV NODE_ENV=development

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json ./
RUN npx prisma generate

COPY . .

EXPOSE 4000 9229

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["npm", "run", "start:dev"]

# -----------------------------------------------------------------------------
# 4. production — runtime only
#
# MUST REMAIN THE LAST STAGE. `docker build` with no `--target` builds whichever
# stage comes last, and several hosts (Render blueprints, for one) provide no
# way to specify a target. With `development` last, those platforms silently
# deploy `nest start --watch`, which recompiles TypeScript in-process and dies
# with a heap OOM on a small instance.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS production

WORKDIR /app

# `openssl` for Prisma; `tini` so signals reach Node directly — without an init,
# PID 1 does not forward SIGTERM and the graceful shutdown hooks never run.
RUN apk add --no-cache openssl tini

ENV NODE_ENV=production \
    PORT=4000 \
    NODE_OPTIONS=--enable-source-maps

COPY --from=deps    /app/node_modules ./node_modules
COPY --from=build   /app/dist         ./dist
COPY --chown=node:node prisma         ./prisma
# `migrate deploy` runs at container start and reads its URL from this config.
COPY prisma.config.ts tsconfig.json package.json ./

# Never run as root. The `node` user ships with the base image.
USER node

EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD ["node", "dist/health-check.js"]

ENTRYPOINT ["/sbin/tini", "--"]

# Migrations run at container start rather than at build time: the database is
# not reachable during a build, and a rolling deploy needs the schema applied
# before the new code serves traffic.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
