import { Pool, type PoolClient } from 'pg';

let pool: Pool | undefined;

export class DatabaseUnavailableError extends Error {
  constructor() { super('Customer accounts are not yet enabled in this environment.'); }
}

export function databaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function getDatabase(): Pool {
  if (!process.env.DATABASE_URL) throw new DatabaseUnavailableError();
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 6,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 10000,
      statement_timeout: 5000,
      ...(process.env.DATABASE_SSL_MODE === 'require'
        ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    // Handle idle-pool errors without making the Node process crash.
    pool.on('error', () => { /* health-check alerts are configured separately */ });
  }
  return pool;
}

export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDatabase().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
