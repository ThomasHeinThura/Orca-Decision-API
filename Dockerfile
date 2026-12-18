# Stage 1: build runtime rootfs from Alpine packages and bundle the two entrypoints
FROM alpine:3.24 AS builder

RUN apk add --no-cache nodejs npm esbuild ca-certificates-bundle

# Assemble a minimal, multi-arch-safe runtime rootfs before copying app code
# so BuildKit caches this layer across source-only rebuilds.
RUN set -eu; \
  mkdir -p /rootfs/usr/bin /rootfs/usr/lib /rootfs/lib /rootfs/etc/ssl/certs /rootfs/usr/share; \
  cp -p /usr/bin/node /rootfs/usr/bin/node; \
  ldd /usr/bin/node \
    | awk '/=>/ && $3 ~ /^\// { print $3 } $1 ~ /^\// { print $1 }' \
    | sort -u \
    | while IFS= read -r lib; do \
        mkdir -p "/rootfs$(dirname "$lib")"; \
        cp -Lp "$lib" "/rootfs$lib"; \
      done; \
  for link in /lib/libc.musl-*.so.1; do \
    [ -L "$link" ] && cp -a "$link" "/rootfs$link"; \
  done; \
  cp -a /usr/share/icu /rootfs/usr/share/icu; \
  cp -Lp /etc/ssl/certs/ca-certificates.crt /rootfs/etc/ssl/certs/ca-certificates.crt; \
  ln -s certs/ca-certificates.crt /rootfs/etc/ssl/cert.pem; \
  printf 'orca:x:10001:10001:orca:/app:/sbin/nologin\n' > /rootfs/etc/passwd; \
  printf 'orca:x:10001:\n' > /rootfs/etc/group; \
  chmod 0644 /rootfs/etc/passwd /rootfs/etc/group

WORKDIR /build

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY src ./src

# Tree-shake and bundle both entrypoints with shared code splitting so unused
# HTTP/OAuth transport deps from @modelcontextprotocol/sdk are omitted.
# Keep identifier names for readable crash traces while removing whitespace/dead syntax.
RUN set -eu; \
  mkdir -p /out/src; \
  esbuild src/server.js src/webhook-server.js \
    --bundle \
    --splitting \
    --platform=node \
    --target=node24 \
    --format=esm \
    --minify-whitespace \
    --minify-syntax \
    --outdir=/out/src; \
  printf '{"type":"module"}\n' > /out/package.json; \
  chmod 0555 /out /out/src; \
  chmod 0444 /out/package.json /out/src/*

# Stage 2: distroless scratch runtime — no shell, no package manager, no curl/openssl CLI
FROM scratch

LABEL org.opencontainers.image.title="orca-decision-api"
LABEL org.opencontainers.image.description="Microsoft Decision 1.1 integration for Orca Desktop and CLI coding agents"
LABEL org.opencontainers.image.source="https://github.com/ThomasHeinThura/Orca-Decision-API"
LABEL org.opencontainers.image.licenses="Apache-2.0"

ENV NODE_ENV=production \
    PATH=/usr/bin

COPY --from=builder /rootfs /
WORKDIR /app
COPY --from=builder /out /app

USER orca

CMD ["node", "src/server.js"]
