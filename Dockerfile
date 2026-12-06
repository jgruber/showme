# syntax=docker/dockerfile:1.6

FROM node:22-alpine
WORKDIR /app

# Sibling package. See docker-compose.yml → build.additional_contexts.
# The file:../room-client-node dep in package.json resolves because
# node_modules/room-client-node is an npm-created symlink to this dir.
COPY --from=room-client-node / /app/room-client-node/

WORKDIR /app/showmedonttellme
ENV NODE_ENV=production \
    PORT=3000

# su-exec lets the entrypoint chown the mounted volume as root, then drop to
# the unprivileged `node` user before starting the server.
RUN apk add --no-cache su-exec

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY server.js ./
COPY public ./public

# Seed deck file. At runtime /app/showmedonttellme/data is mounted as a
# volume; the entrypoint seeds it on first boot if cards.json isn't there
# yet.
COPY cards.json /app/showmedonttellme/cards.seed.json

RUN printf '#!/bin/sh\nset -e\ncd /app/showmedonttellme\nmkdir -p data\nchown -R node:node data\nif [ ! -f data/cards.json ]; then\n  cp cards.seed.json data/cards.json\n  chown node:node data/cards.json\nfi\nln -sfn data/cards.json cards.json\nexec su-exec node:node node server.js\n' > /entrypoint.sh \
    && chmod +x /entrypoint.sh \
    && chown -R node:node /app

# Entrypoint runs as root to fix volume perms, then drops to `node`.
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/" > /dev/null 2>&1 || exit 1

ENTRYPOINT ["/entrypoint.sh"]
