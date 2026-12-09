import 'server-only';
import { Pool } from 'pg';

const globalResetDb = globalThis as typeof globalThis & { omsResetPool?: Pool };

export function resetDb(): Pool {
  if (globalResetDb.omsResetPool) return globalResetDb.omsResetPool;
  const connectionString = (process.env.DEMO_RESET_DATABASE_URL ?? '').trim();
  const ca = process.env.DATABASE_CA_CERT;
  if (!connectionString) {
    throw new Error('Thiếu DEMO_RESET_DATABASE_URL.');
  }
  if (process.env.VERCEL && !ca) {
    throw new Error('Thiếu DATABASE_CA_CERT của PostgreSQL.');
  }
  if (ca && connectionString.includes('?')) {
    throw new Error('Không thêm query string vào DEMO_RESET_DATABASE_URL khi dùng DATABASE_CA_CERT.');
  }
  return (globalResetDb.omsResetPool ??= new Pool({
    connectionString,
    max: 3,
    connectionTimeoutMillis: 4000,
    ...(ca ? { ssl: { ca, rejectUnauthorized: true } } : {}),
  }));
}

export function hasResetDbConfig(): boolean {
  return Boolean((process.env.DEMO_RESET_DATABASE_URL ?? '').trim());
}
