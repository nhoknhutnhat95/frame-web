# syntax=docker/dockerfile:1

# Frame Review runtime image.
#
# Multi-stage: dependencies and the build happen in a full Node image, and only
# the standalone server output plus ffmpeg ship in the final layer.

ARG NODE_VERSION=24-bookworm-slim

# --- Dependencies -----------------------------------------------------------
FROM node:${NODE_VERSION} AS deps
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

# --- Build ------------------------------------------------------------------
FROM node:${NODE_VERSION} AS builder
WORKDIR /app

RUN corepack enable

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# next.config.ts only emits the standalone bundle when this is set.
ENV BUILD_STANDALONE=1
ENV NEXT_TELEMETRY_DISABLED=1

# The build validates env at module scope in a few places; these are build-time
# placeholders only and are replaced by the real values at runtime.
ENV MONGODB_URI=mongodb://placeholder:27017 \
    MONGODB_DB=frame_review \
    BETTER_AUTH_SECRET=build-time-placeholder-secret \
    BETTER_AUTH_URL=http://localhost:3000 \
    PUBLIC_APP_URL=http://localhost:3000

RUN pnpm build

# --- Runtime ----------------------------------------------------------------
FROM node:${NODE_VERSION} AS runner
WORKDIR /app

# ffmpeg and ffprobe are required for metadata and poster generation.
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg ca-certificates && \
    rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    STORAGE_ROOT=/data/media \
    FFMPEG_PATH=ffmpeg \
    FFPROBE_PATH=ffprobe

# Run as an unprivileged user. The node image already provides uid/gid 1000.
RUN mkdir -p /data/media && chown -R node:node /data

COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]

# --- Review deadline worker -------------------------------------------------
#
# A second image rather than a second process in the app container: the worker
# has to keep running whether or not anyone is serving traffic, and a crash in
# one must not take the other down. It shares the build's node_modules but runs
# the TypeScript sources directly through tsx, so there is exactly one copy of
# the worker logic and it is the one the tests exercise.
FROM node:${NODE_VERSION} AS worker
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    STORAGE_ROOT=/data/media

RUN mkdir -p /data/media && chown -R node:node /data

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json tsconfig.json ./
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node src ./src

USER node

# `--conditions react-server` satisfies the `server-only` marker the services
# import; without it the first import throws.
CMD ["./node_modules/.bin/tsx", "--conditions", "react-server", \
     "scripts/process-review-deadlines.ts", "--watch"]

# --- Transcode worker -------------------------------------------------------
#
# The deadline worker decides things; this one runs ffmpeg, so it is the review
# image plus the binaries. A separate stage rather than putting ffmpeg in both:
# the deadline worker would carry a hundred megabytes it never calls, and a
# single shared image would let a transcoder be built from a stage that cannot
# transcode — which fails at the first job rather than at build time.
FROM worker AS transcoder
USER root
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg ca-certificates && \
    rm -rf /var/lib/apt/lists/*
USER node

CMD ["./node_modules/.bin/tsx", "--conditions", "react-server", \
     "scripts/process-transcodes.ts", "--watch"]
