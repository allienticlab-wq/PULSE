import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env['DATABASE_URL'];
const ssl =
  process.env['DATABASE_SSL'] === 'true' || process.env['SQL_SSL'] === 'true';

let dbCredentials:
  | { url: string }
  | {
      host: string;
      port?: number;
      user: string;
      password: string;
      database: string;
      ssl: boolean;
    };

if (databaseUrl) {
  dbCredentials = { url: databaseUrl };
} else {
  const sqlHost = process.env['SQL_HOST'];
  const sqlDbName = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_ADMIN_USER'] ?? process.env['SQL_USER'];
  const password = process.env['SQL_ADMIN_PASSWORD'] ?? process.env['SQL_PASSWORD'];
  const port = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined;

  if (!sqlHost) throw new Error('DATABASE_URL or SQL_HOST must be set in environment variables.');
  if (!sqlDbName) throw new Error('SQL_DB_NAME must be set when DATABASE_URL is not provided.');
  if (!user) throw new Error('SQL_ADMIN_USER (or SQL_USER) must be set.');
  if (!password) throw new Error('SQL_ADMIN_PASSWORD (or SQL_PASSWORD) must be set.');

  dbCredentials = {
    host: sqlHost,
    ...(port && Number.isFinite(port) ? { port } : {}),
    user,
    password,
    database: sqlDbName,
    ssl,
  };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials,
  verbose: true,
});
