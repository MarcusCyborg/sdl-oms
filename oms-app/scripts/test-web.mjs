import { checkTestDb, testDbTarget, testWebUrl } from './test-db-target.mjs';

const { connectionString } = testDbTarget();
const port = new URL(testWebUrl()).port;
await checkTestDb();

let appUrl = connectionString;
if (process.env.OMS_TEST_APP_DATABASE_URL) {
  const base = new URL(connectionString);
  const override = new URL(process.env.OMS_TEST_APP_DATABASE_URL);
  if (
    override.protocol !== base.protocol ||
    override.hostname !== base.hostname ||
    override.port !== base.port ||
    override.pathname !== base.pathname
  ) {
    throw new Error('OMS_TEST_APP_DATABASE_URL phải trỏ cùng DB thử đã xác minh.');
  }
  appUrl = override.href;
}

// Next inherits exactly the verified URL. Empty values also override .env.local.
Object.assign(process.env, { DATABASE_URL: appUrl, DATABASE_CA_CERT: '', VERCEL: '' });
process.argv = [process.execPath, 'next', 'start', '--hostname', '127.0.0.1', '--port', port];
await import('next/dist/bin/next');
