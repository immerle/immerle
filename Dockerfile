# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# ---- web app stage ----
# Pin to the build platform: the export is static web assets (arch-independent),
# so we build it once natively instead of emulating it per target arch.
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:44fce696f38ba8c987c4db89954051000bbd05ffd8d8659ba15ed4a8602e937f AS ui
WORKDIR /ui
COPY ui/package.json ui/package-lock.json ./
RUN --mount=type=cache,id=npm-expo57,target=/root/.npm,sharing=locked npm ci --legacy-peer-deps
COPY ui/ ./
RUN npm run export:web

# ---- build stage ----
# Also pinned to the build platform; Go cross-compiles to $TARGETARCH natively,
# which is far faster than running the toolchain under QEMU emulation.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine@sha256:f2c872bcee949b7be9c490efd02b48a8a2fbf947cdf533f1c58525ec9d8170fd AS build
WORKDIR /src
ARG TARGETOS TARGETARCH

# Cache modules.
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY . .
# Overlay the freshly exported web app so //go:embed picks it up.
COPY --from=ui /ui/dist ./ui/dist
ARG VERSION=docker
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -ldflags "-s -w -X main.version=${VERSION}" -o /out/immerle ./cmd/immerle

# ---- runtime stage ----
FROM alpine:3.25@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache ffmpeg ca-certificates && \
    adduser -D -u 10001 immerle
WORKDIR /app
COPY --from=build /out/immerle /usr/local/bin/immerle

# Pre-create the mount points owned by the non-root user. A fresh named volume
# inherits this ownership, so the server (running as uid 10001) can create the
# SQLite database and write derived data under /data.
RUN mkdir -p /data /music && chown -R immerle:immerle /data /music /app

# Library (read-only mount) and derived data.
VOLUME ["/music", "/data"]
ENV LIBRARY_DATA_DIR=/data \
    DATABASE_DSN=/data/immerle.db \
    PORT=4533

EXPOSE 4533
USER immerle

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD wget -qO- http://127.0.0.1:4533/ping || exit 1

ENTRYPOINT ["immerle"]
# Config comes from the environment (and an optional /app/.env). Runtime settings
# (provider behaviour, avatars, scan, federation) are managed via the admin API.
CMD []
