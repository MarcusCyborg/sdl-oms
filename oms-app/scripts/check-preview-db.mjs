import { connect } from './connect.mjs';

const projectRef = process.env.OMS_PREVIEW_PROJECT_REF;
if (!projectRef || !/^[a-z0-9]+$/.test(projectRef)) throw new Error('Thiếu hoặc sai OMS_PREVIEW_PROJECT_REF.');
if (!process.env.DATABASE_URL) throw new Error('Thiếu DATABASE_URL của Supabase preview.');

let url;
try {
  url = new URL(process.env.DATABASE_URL);
} catch {
  throw new Error('DATABASE_URL không phải URL PostgreSQL hợp lệ.');
}
if (url.protocol !== 'postgresql:' || !url.hostname.endsWith('.pooler.supabase.com') || url.port !== '5432'
    || url.username !== `postgres.${projectRef}` || url.pathname !== '/postgres'
    || url.searchParams.toString() !== 'sslmode=verify-full') {
  throw new Error('DATABASE_URL không khớp Session pooler của Supabase preview với TLS xác minh đầy đủ.');
}

const client = await connect();
try {
  const { rows: [db] } = await client.query('SELECT current_database() AS name');
  if (db.name !== 'postgres') throw new Error('Kết nối preview không trả về database postgres.');
  console.log(`Đã xác nhận Supabase preview ${projectRef}, database ${db.name}.`);
} finally {
  await client.end();
}
