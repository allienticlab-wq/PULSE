import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function buildPoolConfig(): PoolConfig {
  const sslEnabled =
    process.env['DATABASE_SSL'] === 'true' || process.env['SQL_SSL'] === 'true';
  const ssl = sslEnabled ? { rejectUnauthorized: false } : undefined;
  const max = Number(process.env['DB_POOL_MAX'] ?? 20);
  const shared: PoolConfig = {
    ssl,
    max: Number.isFinite(max) && max > 0 ? max : 20,
    // Recycle idle clients before Cloud SQL scale-to-zero / proxy terminates them
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 20_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    allowExitOnIdle: true,
  };

  if (process.env['DATABASE_URL']) {
    return {
      ...shared,
      connectionString: process.env['DATABASE_URL'],
    };
  }

  const port = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
  return {
    ...shared,
    host: process.env['SQL_HOST'],
    port: port && Number.isFinite(port) ? port : undefined,
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
  };
}

function isExpectedIdleDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const pgErr = err as { code?: string; message?: string };
  const code = pgErr.code ?? '';
  const msg = (pgErr.message ?? '').toLowerCase();
  return (
    code === '57P01' || // admin_shutdown
    code === '57P02' || // crash_shutdown
    code === '57P03' || // cannot_connect_now
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT' ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('connection terminated') ||
    msg.includes('terminating connection due to administrator command')
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(buildPoolConfig());

    // pg.Pool automatically removes errored idle clients and opens fresh ones on the next query.
    // Ignore expected idle disconnects from Cloud SQL scale-to-zero / proxy resets.
    global._postgresPool.on('error', (err) => {
      if (isExpectedIdleDisconnect(err)) {
        return;
      }
      console.warn('SQL pool idle client recycled:', err instanceof Error ? err.message : String(err));
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

