import 'server-only';
import { Pool } from 'pg';

const globalDb = globalThis as typeof globalThis & { omsPool?: Pool };

export function db() {
  if (globalDb.omsPool) return globalDb.omsPool;
  const connectionString = process.env.DATABASE_URL;
  const ca = process.env.DATABASE_CA_CERT;
  if (!connectionString) throw new Error('Thiếu DATABASE_URL.');
  if (process.env.VERCEL && !ca) throw new Error('Thiếu DATABASE_CA_CERT của PostgreSQL preview.');
  // pg replaces the explicit CA if the URL carries its own TLS settings.
  if (ca && connectionString.includes('?')) throw new Error('Không thêm query string vào DATABASE_URL khi dùng DATABASE_CA_CERT.');
  return (globalDb.omsPool ??= new Pool({
    connectionString,
    max: 6,
    connectionTimeoutMillis: 4000,
    ...(ca ? { ssl: { ca, rejectUnauthorized: true } } : {}),
  }));
}
