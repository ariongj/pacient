import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import * as schema from './schema.js';

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  // Per API process; keep (instances × DB_POOL_MAX) below the database's connection limit.
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: 30_000,
});

// When the database ends an idle connection (a restart, a failover, an administrator), the pool
// reports it here and replaces the connection on the next query. Without a listener Node treats
// it as an unhandled 'error' event and the whole API process exits.
pool.on('error', (err) => {
  logger.error({ err }, 'An idle database connection was closed; the pool opens a new one');
});

export const db = drizzle(pool, { schema, casing: 'snake_case' });

export type Database = NodePgDatabase<typeof schema>;
/** A transaction handle or the root db – services accept either so they compose in transactions. */
export type Executor = Parameters<Parameters<Database['transaction']>[0]>[0] | Database;
