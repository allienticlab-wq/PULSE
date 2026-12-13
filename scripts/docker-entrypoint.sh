#!/bin/sh
set -e

if [ "${AUTO_MIGRATE}" = "true" ]; then
  echo "[Pulse] Syncing PostgreSQL schema with Drizzle..."
  npm run db:push
fi

echo "[Pulse] Starting production server on port ${PORT:-3000}..."
exec npx tsx server.ts
