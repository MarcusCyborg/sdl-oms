import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import pg from 'pg';

const [command] = process.argv.slice(2);
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Dùng PostgreSQL riêng và .env.local theo README trên nền tảng này.');
if (!['start', 'stop'].includes(command)) throw new Error('Dùng npm run db:start hoặc npm run db:stop.');
const port = Number(process.env.OMS_DB_PORT ?? 55432);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('OMS_DB_PORT phải là cổng từ 1024 đến 65535.');
const base = resolve('.postgres');
const data = join(base, 'data');
const bin = resolve('node_modules/@embedded-postgres/windows-x64/native/bin');
const versionFile = join(data, 'PG_VERSION');
const metaFile = join(base, 'credentials.json');
const envFile = resolve('.env.local');
const logFile = join(base, 'postgres.log');
const executable = (name) => join(bin, `${name}.exe`);

function run(name, args, accept = [0]) {
  const result = spawnSync(executable(name), args, { encoding: 'utf8', windowsHide: true,
    stdio: args[0] === 'start' ? 'ignore' : 'pipe', timeout: 60_000 });
  if (result.error || !accept.includes(result.status)) {
    throw new Error(`${name} thất bại (${result.status}): ${result.error?.message ?? ''}\n${result.stdout ?? ''}${result.stderr ?? ''}\nLog PostgreSQL: ${logFile}`);
  }
  return result;
}

if (command === 'stop') {
  if (!existsSync(versionFile) || run('pg_ctl', ['status', '-D', data], [0, 3]).status === 3) {
    console.log('PostgreSQL demo đã dừng.');
  } else {
    run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w']);
    console.log('Đã dừng PostgreSQL demo.');
  }
} else {
  if (!existsSync(executable('pg_ctl'))) throw new Error('Thiếu PostgreSQL portable. Chạy npm ci hoặc dùng DB demo riêng theo README.');
  if (!existsSync(metaFile) && (existsSync(versionFile) || existsSync(envFile))) {
    throw new Error('Đã có cấu hình DB. Dùng cấu hình hiện tại; không ghi đè bằng PostgreSQL portable.');
  }
  mkdirSync(base, { recursive: true });
  if (!existsSync(metaFile)) {
    writeFileSync(metaFile, JSON.stringify({ password: randomBytes(24).toString('hex'), port }), { flag: 'wx' });
  }
  const credentials = JSON.parse(readFileSync(metaFile, 'utf8'));
  if (process.env.OMS_DB_PORT !== undefined && credentials.port !== port) throw new Error('Cluster demo đã được cấu hình cổng khác. Bỏ OMS_DB_PORT để dùng lại cổng đó.');
  const url = `postgresql://oms_demo:${credentials.password}@127.0.0.1:${credentials.port}`;
  const environment = `DATABASE_URL=${url}/oms_sdl_demo`;
  if (existsSync(envFile) && !readFileSync(envFile, 'utf8').split(/\r?\n/).includes(environment)) throw new Error('Giữ nguyên .env.local hiện có; cấu hình này không trỏ tới cluster portable.');

  if (!existsSync(versionFile)) {
    const passwordFile = join(base, 'init-password');
    writeFileSync(passwordFile, `${credentials.password}\n`);
    try {
      run('initdb', ['-D', data, '-U', 'oms_demo', '-A', 'scram-sha-256', '--no-locale', '-E', 'UTF8', `--pwfile=${passwordFile}`]);
    } finally {
      rmSync(passwordFile, { force: true });
    }
  }

  if (run('pg_ctl', ['status', '-D', data], [0, 3]).status === 3) {
    run('pg_ctl', ['start', '-D', data, '-l', logFile, '-o', `-h 127.0.0.1 -p ${credentials.port}`, '-w', '-t', '20']);
  }
  const client = new pg.Client({ connectionString: `${url}/postgres`, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows: [actual] } = await client.query('SHOW data_directory');
    if (resolve(actual.data_directory).toLowerCase() !== data.toLowerCase()) throw new Error('Cổng đang trỏ tới cluster khác. Không thay đổi DB đó.');
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', ['oms_sdl_demo']);
    if (!rowCount) await client.query('CREATE DATABASE oms_sdl_demo');
  } finally {
    await client.end();
  }
  if (!existsSync(envFile)) writeFileSync(envFile, `${environment}\n`, { flag: 'wx' });
  console.log(`PostgreSQL demo: 127.0.0.1:${credentials.port}/oms_sdl_demo (.env.local)`);
}
