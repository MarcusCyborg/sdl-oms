import { isAbsolute, normalize } from 'node:path';
import pg from 'pg';

export function testDbTarget(env = process.env) {
  let expected;
  try {
    expected = JSON.parse(env.OMS_TEST_DB_IDENTITY ?? '');
  } catch {
    throw new Error('Thiếu hoặc sai OMS_TEST_DB_IDENTITY. Dùng npm run test:m4:local.');
  }
  if (!expected || !Number.isInteger(expected.port) || expected.port < 1024 || expected.port > 65535 ||
      !/^oms_test_[a-f0-9]{12}_[a-z0-9]+$/.test(expected.database ?? '') ||
      typeof expected.dataDirectory !== 'string' || !isAbsolute(expected.dataDirectory)) {
    throw new Error('Định danh PostgreSQL thử không hợp lệ.');
  }
  let url;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    throw new Error('Thiếu hoặc sai DATABASE_URL của lượt thử.');
  }
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('PostgreSQL thử phải dùng địa chỉ loopback dạng số.');
  }
  // pg accepts connection options in the query string that can override the URL authority.
  if (url.href.includes('?') || url.href.includes('#') || !url.username || !url.password || !/^\/[a-z0-9_]+$/.test(url.pathname)) {
    throw new Error('DATABASE_URL của lượt thử thiếu thông tin hoặc chứa tùy chọn không được phép.');
  }
  if (Number(url.port) !== expected.port) throw new Error('Sai cổng PostgreSQL thử.');
  return { connectionString: url.href, expected, host: url.hostname === '[::1]' ? '::1' : url.hostname };
}

function comparablePath(path) {
  const value = normalize(path);
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

export async function verifyTestDb(client, target) {
  let actual;
  try {
    ({ rows: [actual] } = await client.query(`SELECT pg_catalog.current_database() AS database,
      pg_catalog.host(pg_catalog.inet_server_addr()) AS host, pg_catalog.inet_server_port() AS port,
      pg_catalog.current_setting('data_directory') AS "dataDirectory"`));
  } catch {
    throw new Error('Không đọc được định danh PostgreSQL thử.');
  }
  if (actual.host !== target.host || actual.port !== target.expected.port) throw new Error('Sai địa chỉ hoặc cổng thực của PostgreSQL thử.');
  if (actual.database !== target.expected.database) throw new Error('Sai tên DB thử (current_database).');
  if (comparablePath(actual.dataDirectory) !== comparablePath(target.expected.dataDirectory)) throw new Error('Sai cluster PostgreSQL thử (data_directory).');
}

export async function connectTestDb(env = process.env) {
  const target = testDbTarget(env);
  const client = new pg.Client({ connectionString: target.connectionString, connectionTimeoutMillis: 4000 });
  try {
    await client.connect().catch(() => { throw new Error('Không kết nối được PostgreSQL thử.'); });
    await verifyTestDb(client, target);
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}

export async function checkTestDb(env = process.env) {
  const client = await connectTestDb(env);
  await client.end();
}

export function testWebUrl(env = process.env) {
  const port = Number(env.OMS_TEST_WEB_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Thiếu hoặc sai OMS_TEST_WEB_PORT.');
  return `http://127.0.0.1:${port}`;
}
