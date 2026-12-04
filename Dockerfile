# syntax=docker/dockerfile:1.6

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY package-lock.json* ./
COPY server.js ./
COPY public ./public

# Seed deck file. At runtime /app/data is mounted as a volume; the entrypoint
# seeds it on first boot if cards.json isn't there yet.
COPY cards.json /app/cards.seed.json

RUN printf '#!/bin/sh\nset -e\nmkdir -p /app/data\nif [ ! -f /app/data/cards.json ]; then\n  cp /app/cards.seed.json /app/data/cards.json\nfi\nln -sfn /app/data/cards.json /app/cards.json\nexec node server.js\n' > /entrypoint.sh \
    && chmod +x /entrypoint.sh \
    && chown -R node:node /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/" > /dev/null 2>&1 || exit 1

ENTRYPOINT ["/entrypoint.sh"]
