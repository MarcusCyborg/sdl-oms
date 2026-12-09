import { checkTestDb, testDbTarget, testWebUrl } from './test-db-target.mjs';

const { connectionString } = testDbTarget();
const port = new URL(testWebUrl()).port;
await checkTestDb();
// Next inherits exactly the verified URL. Empty values also override .env.local.
Object.assign(process.env, { DATABASE_URL: connectionString, DATABASE_CA_CERT: '', VERCEL: '' });
process.argv = [process.execPath, 'next', 'start', '--hostname', '127.0.0.1', '--port', port];
await import('next/dist/bin/next');
