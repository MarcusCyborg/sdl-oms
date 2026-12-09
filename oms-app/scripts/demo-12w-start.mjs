import { demoDbName as resolveDemoName, checkedDemoUrl } from './demo-12w-target.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const demoDbName = resolveDemoName();
const port = process.env.OMS_DEMO_12W_PORT || '3002';
let targetUrl = process.env.OMS_DEMO_DATABASE_URL || '';

if (!targetUrl) {
  const credPath = resolve('.postgres/credentials.json');
  if (!existsSync(credPath)) {
    throw new Error('Chưa có .postgres/credentials.json. Hãy chạy npm run db:start và npm run demo:12w:setup trước.');
  }
  const creds = JSON.parse(readFileSync(credPath, 'utf8'));
  targetUrl = `postgresql://oms_demo:${encodeURIComponent(creds.password)}@127.0.0.1:${creds.port}/${demoDbName}`;
}

targetUrl = checkedDemoUrl(targetUrl, demoDbName).href;

const useDev = process.argv.includes('--dev');
const mode = useDev ? 'dev' : 'start';
console.log(`Khởi động OMS SDL với DB demo 12 tuần (${demoDbName}) tại http://127.0.0.1:${port} (${mode})`);

const res = spawnSync(
  process.execPath,
  ['node_modules/next/dist/bin/next', mode, '--hostname', '127.0.0.1', '--port', String(port)],
  {
    env: { ...process.env, DATABASE_URL: targetUrl, DATABASE_CA_CERT: '', VERCEL: '' },
    stdio: 'inherit',
    windowsHide: false,
  },
);
process.exit(res.status ?? 1);
