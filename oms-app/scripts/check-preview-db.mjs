import { connect } from './connect.mjs';

const expected = process.env.OMS_PREVIEW_DB_NAME;
if (!expected) throw new Error('Thiếu OMS_PREVIEW_DB_NAME của DB preview.');
if (!process.env.DATABASE_URL) throw new Error('Thiếu DATABASE_URL nội bộ của DB preview.');

const client = await connect();
try {
  const { rows: [db] } = await client.query('SELECT current_database() AS name');
  if (db.name !== expected) throw new Error(`Sai DB đích: nhận ${db.name}, cần ${expected}.`);
  console.log(`Đã xác nhận DB preview: ${db.name}`);
} finally {
  await client.end();
}
