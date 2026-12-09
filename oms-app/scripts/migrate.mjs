import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { connect, withTransaction } from './connect.mjs';

const folder = new URL('../db/migrations/', import.meta.url);
const files = (await readdir(folder)).filter(file => /^\d{3}_.+\.sql$/.test(file)).sort();
const client = await connect();
try {
  await withTransaction(client, async () => {
    await client.query('SELECT pg_advisory_xact_lock(55332, 1)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const file of files) {
      const sql = (await readFile(new URL(file, folder), 'utf8')).replaceAll('\r\n', '\n');
      const version = file.split('_')[0];
      const checksum = createHash('sha256').update(sql).digest('hex');
      const { rows: [previous] } = await client.query('SELECT checksum FROM schema_migrations WHERE version = $1', [version]);
      if (previous) {
        if (checksum !== previous.checksum) throw new Error(`Migration đã áp dụng nhưng bị đổi: ${file}`);
        console.log(`Đã có ${file}`);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1,$2)', [version, checksum]);
      console.log(`Áp dụng ${file}`);
    }
  });
} finally {
  await client.end();
}
