import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { pool } from '../src/db/client.js';

/**
 * A database restart, a failover or an administrator ends idle connections. node-postgres reports
 * that as an 'error' event on the pool, and without a listener Node ends the whole API process.
 * Here the server ends one of the pool's idle connections; the next query must simply work (an
 * unhandled 'error' event would fail this run).
 */
describe('a database connection closed by the server', () => {
  it('is replaced by the pool without ending the process', async () => {
    const { rows } = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const pid = rows[0]!.pid;
    const admin = new pg.Client({ connectionString: env.DATABASE_URL });
    await admin.connect();
    try {
      const ended = await admin.query<{ ok: boolean }>('SELECT pg_terminate_backend($1) AS ok', [
        pid,
      ]);
      expect(ended.rows[0]!.ok).toBe(true);
    } finally {
      await admin.end();
    }
    // Give the pool time to notice the closed connection.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const again = await pool.query<{ one: number }>('SELECT 1 AS one');
    expect(again.rows[0]!.one).toBe(1);
  });
});
