# syntax=docker/dockerfile:1

# ---- Stage 1: Install & Build Vite Production Bundle ----
FROM node:22-alpine AS builder
WORKDIR /app
ENV NODE_ENV=development

COPY package.json .npmrc ./
RUN npm install --include=dev --legacy-peer-deps --no-audit --no-fund

COPY . .

RUN npm run build

# ---- Stage 2: Minimal Production Runtime ----
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV UPLOAD_DIR=/data/uploads

# Create non-root user and persistent uploads directory
RUN addgroup -S pulse && adduser -S pulse -G pulse \
  && mkdir -p /data/uploads \
  && chown -R pulse:pulse /app /data/uploads

COPY --from=builder --chown=pulse:pulse /app/package.json ./package.json
COPY --from=builder --chown=pulse:pulse /app/node_modules ./node_modules
COPY --from=builder --chown=pulse:pulse /app/dist ./dist
COPY --from=builder --chown=pulse:pulse /app/server.ts ./server.ts
COPY --from=builder --chown=pulse:pulse /app/tsconfig.json ./tsconfig.json
COPY --from=builder --chown=pulse:pulse /app/src ./src
COPY --from=builder --chown=pulse:pulse /app/scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh

RUN chmod +x ./scripts/docker-entrypoint.sh

USER pulse
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1

ENTRYPOINT ["./scripts/docker-entrypoint.sh"]
