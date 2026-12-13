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

  if (process.env['DATABASE_URL']) {
    return {
      connectionString: process.env['DATABASE_URL'],
      ssl,
      max: Number.isFinite(max) && max > 0 ? max : 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    };
  }

  const port = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;
  return {
    host: process.env['SQL_HOST'],
    port: port && Number.isFinite(port) ? port : undefined,
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    ssl,
    max: Number.isFinite(max) && max > 0 ? max : 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(buildPoolConfig());

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

