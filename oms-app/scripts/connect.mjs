import pg from 'pg';
import { connectTestDb } from './test-db-target.mjs';

export async function connect() {
  if (process.env.OMS_TEST_DB_IDENTITY !== undefined) return connectTestDb();
  if (!process.env.DATABASE_URL) throw new Error('Thiếu DATABASE_URL trong .env.local. Chạy npm run db:start trước.');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  return client;
}

export async function withTransaction(client, fn) {
  await client.query('BEGIN');
  try {
    const value = await fn(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
