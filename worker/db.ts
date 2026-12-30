import { Pool, neon, type PoolClient } from '@neondatabase/serverless';
import type { Env } from './env';

export function getSql(env: Env) {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL secret is not configured.');
  }
  return neon(env.DATABASE_URL);
}

export async function withTransaction<T>(
  env: Env,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL secret is not configured.');
  }
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error after fatal disconnect
    }
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}
