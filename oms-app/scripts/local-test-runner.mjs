import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connectTestDb } from './test-db-target.mjs';

export function createIsolatedRunner(prefix) {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !process.env.npm_execpath) {
    throw new Error(`Chạy kiểm thử trên Windows x64 với PostgreSQL portable từ npm ci.`);
  }

  const root = mkdtempSync(join(tmpdir(), prefix));
  const runId = randomBytes(6).toString('hex');
  const dbName = suffix => `oms_test_${runId}_${suffix}`;
  const bin = resolve('node_modules/@embedded-postgres/windows-x64/native/bin');
  const started = [];
  // Ignore inherited PostgreSQL connection defaults (including PGSERVICE and PGOPTIONS).
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
  Object.assign(cleanEnv, { VERCEL: '', DATABASE_CA_CERT: '', NEXT_TELEMETRY_DISABLED: '1' });

  async function freePort() {
    const socket = net.createServer();
    await new Promise((resolveSocket, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolveSocket));
    const { port } = socket.address();
    await new Promise((resolveSocket, reject) => socket.close(error => error ? reject(error) : resolveSocket()));
    return port;
  }

  function postgres(command, args) {
    const starting = args[0] === 'start';
    const result = spawnSync(join(bin, `${command}.exe`), args, {
      env: cleanEnv, windowsHide: true, stdio: starting ? 'ignore' : 'pipe', timeout: 60000, encoding: 'utf8',
    });
    if (result.status !== 0) {
      throw new Error(`PostgreSQL portable: ${command} ${starting ? 'start' : ''} thất bại trong ${root}.`);
    }
  }

  async function cluster(label) {
    const port = await freePort();
    const dataDirectory = join(root, label);
    const password = randomBytes(24).toString('hex');
    const pwfile = join(root, `${label}.pw`);
    writeFileSync(pwfile, password + '\n', { flag: 'wx' });
    try {
      postgres('initdb', ['-D', dataDirectory, '-U', 'oms_test', '-A', 'scram-sha-256', '--no-locale', '-E', 'UTF8', `--pwfile=${pwfile}`]);
    } finally {
      rmSync(pwfile, { force: true });
    }
    postgres('pg_ctl', ['start', '-D', dataDirectory, '-l', join(root, `${label}.log`), '-o', `-h 127.0.0.1 -p ${port}`, '-w', '-t', '20']);
    started.push(dataDirectory);
    const env = database => ({
      ...cleanEnv,
      DATABASE_URL: `postgresql://oms_test:${password}@127.0.0.1:${port}/${database}`,
      OMS_TEST_DB_IDENTITY: JSON.stringify({ port, database, dataDirectory }),
    });
    return { port, dataDirectory, env };
  }

  async function usingDb(env, fn) {
    const client = await connectTestDb(env);
    try { return await fn(client); } finally { await client.end(); }
  }

  async function provision(targetCluster, databases) {
    const admin = targetCluster.env('postgres');
    const pg = (await import('pg')).default;
    const client = new pg.Client({ connectionString: admin.DATABASE_URL, connectionTimeoutMillis: 4000 });
    try {
      await client.connect().catch(() => { throw new Error('Không kết nối được cluster vừa khởi tạo.'); });
      const { rows: [actual] } = await client.query(`SELECT current_database() AS db, host(inet_server_addr()) AS host,
        inet_server_port() AS port, current_setting('data_directory') AS dir`);
      assert.equal(actual.db, 'postgres');
      assert.equal(actual.host, '127.0.0.1');
      assert.equal(actual.port, targetCluster.port);
      assert.equal(resolve(actual.dir).toLowerCase(), resolve(targetCluster.dataDirectory).toLowerCase());
      for (const database of databases) {
        assert.match(database, /^oms_test_[a-f0-9]{12}_[a-z0-9]+$/);
        await client.query(`CREATE DATABASE ${database}`);
        await usingDb(targetCluster.env(database), async db => {
          const { rows: [{ tables }] } = await db.query("SELECT count(*)::int AS tables FROM pg_tables WHERE schemaname = 'public'");
          assert.equal(tables, 0);
        });
        console.log(`Đã xác minh DB trắng ${database}, cluster ${targetCluster.dataDirectory}, cổng ${targetCluster.port}.`);
      }
    } finally {
      await client.end();
    }
  }

  function npm(script, env, rejection, args = []) {
    const child = spawnSync(process.execPath, [process.env.npm_execpath, 'run', script, ...args], {
      env, windowsHide: true, stdio: rejection ? 'pipe' : 'inherit', encoding: 'utf8', timeout: 180000,
    });
    if (rejection) {
      if (!child.status || !`${child.stdout} ${child.stderr}`.includes(rejection)) {
        throw new Error(`${script} không từ chối đúng lý do: ${rejection}`);
      }
    } else if (child.status !== 0) {
      throw new Error(`${script} thất bại.`);
    }
  }

  async function decoySnapshot(env) {
    return usingDb(env, async db => {
      const { rows } = await db.query(`SELECT
        (SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public') AS schema,
        (SELECT jsonb_agg(to_jsonb(v) ORDER BY version) FROM demo_seed_versions v) AS seeds,
        (SELECT count(*)::int FROM products) AS products,
        (SELECT count(*)::int FROM sales_orders) AS orders,
        (SELECT count(*)::int FROM invoices) AS invoices,
        (SELECT count(*)::int FROM shipments) AS shipments,
        (SELECT count(*)::int FROM purchase_orders) AS purchase_orders,
        (SELECT count(*)::int FROM goods_receipts) AS goods_receipts,
        (SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM stock_movements m) AS journal,
        (SELECT jsonb_agg(to_jsonb(b) ORDER BY product_id) FROM inventory_balances b) AS balances`);
      return rows[0];
    });
  }

  async function verifyGuards(env, decoys, scripts, label) {
    for (const target of decoys) {
      npm('db:migrate', target);
      npm('db:seed', target);
    }
    const before = await Promise.all(decoys.map(decoySnapshot));
    const wrongDatabase = { ...env.ui, DATABASE_URL: env.bait.DATABASE_URL };
    const wrongCluster = {
      ...env.ui,
      DATABASE_URL: env.decoyUi.DATABASE_URL,
      OMS_TEST_DB_IDENTITY: JSON.stringify({
        port: env.decoyPort,
        database: env.uiName,
        dataDirectory: env.primaryDataDir,
      }),
    };
    const outsideLoopback = {
      ...env.ui,
      DATABASE_URL: `postgresql://test:test@outside.invalid:${env.primaryPort}/${env.uiName}`,
    };
    for (const script of scripts) {
      npm(script, { ...env.ui, OMS_TEST_DB_IDENTITY: '' }, 'Thiếu hoặc sai OMS_TEST_DB_IDENTITY');
      npm(script, outsideLoopback, 'phải dùng địa chỉ loopback dạng số');
      npm(script, wrongDatabase, 'Sai tên DB thử (current_database)');
      npm(script, wrongCluster, 'Sai cluster PostgreSQL thử (data_directory)');
      console.log(`PASS ${label} DB guard: ${script} chặn thiếu định danh, ngoài loopback, sai DB và sai cluster.`);
    }
    assert.deepEqual(await Promise.all(decoys.map(decoySnapshot)), before);
    console.log(`PASS ${label} DB guard: schema, chứng từ, số dư và nhật ký của hai DB mồi không đổi.`);
  }

  function cleanup() {
    const stopErrors = [];
    for (const data of started.reverse()) {
      try { postgres('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w']); } catch (error) { stopErrors.push(error); }
    }
    if (stopErrors.length) {
      process.exitCode = 1;
      console.error(`Không dừng được một PostgreSQL thử; giữ dữ liệu tại ${root}.`);
    } else {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  return { dbName, freePort, cluster, provision, usingDb, npm, verifyGuards, cleanup };
}
