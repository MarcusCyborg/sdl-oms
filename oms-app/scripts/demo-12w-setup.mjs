import { demoDbName as resolveDemoName, checkedDemoUrl } from './demo-12w-target.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { seedDemo12Weeks, SIMULATED_VND_PER_USD } from '../db/seed-demo-12w.mjs';
import { addDays, mondayOfWeek, parseCalendarDate } from '../lib/reporting/period.ts';
import { getExecutiveReport, getInventoryLedgerReport } from '../lib/reporting/queries.ts';
import { resolveReportPeriod } from '../lib/reporting/period.ts';

const resetFlag = process.argv.includes('--reset');
const demoDbName = resolveDemoName();
const seed = process.env.OMS_DEMO_SEED ? Number(process.env.OMS_DEMO_SEED) : 20261209;
const refDate = parseCalendarDate(process.env.OMS_DEMO_REF_DATE ?? '2026-12-09');
if (!refDate || !Number.isSafeInteger(seed)) throw new Error('Ngày tham chiếu hoặc seed không hợp lệ.');

let adminUrl = '';
let targetUrl = process.env.OMS_DEMO_DATABASE_URL || '';

if (!targetUrl) {
  const credPath = resolve('.postgres/credentials.json');
  if (!existsSync(credPath)) {
    throw new Error('Chưa có .postgres/credentials.json. Hãy chạy npm run db:start hoặc đặt OMS_DEMO_DATABASE_URL.');
  }
  const creds = JSON.parse(readFileSync(credPath, 'utf8'));
  const baseUrl = `postgresql://oms_demo:${encodeURIComponent(creds.password)}@127.0.0.1:${creds.port}`;
  targetUrl = checkedDemoUrl(`${baseUrl}/${demoDbName}`, demoDbName).href;
  adminUrl = new URL('/postgres', targetUrl).href;

  const testClient = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 3000 });
  try {
    await testClient.connect();
  } catch {
    console.log('Đang khởi động PostgreSQL portable...');
    const startRes = spawnSync(process.execPath, ['scripts/portable-db.mjs', 'start'], {
      stdio: 'inherit',
      windowsHide: true,
    });
    if (startRes.status !== 0) {
      throw new Error('Không khởi động được PostgreSQL portable.');
    }
  } finally {
    await testClient.end().catch(() => {});
  }
} else {
  const parsed = checkedDemoUrl(targetUrl, demoDbName);
  parsed.pathname = '/postgres';
  adminUrl = parsed.href;
}

const adminClient = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 4000 });
await adminClient.connect();
try {
  const { rowCount } = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [demoDbName]);
  if (rowCount && resetFlag) {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [demoDbName],
    );
    await adminClient.query(`DROP DATABASE ${demoDbName}`);
    await adminClient.query(`CREATE DATABASE ${demoDbName}`);
    console.log(`Đã tạo lại DB demo riêng ${demoDbName}.`);
  } else if (!rowCount) {
    await adminClient.query(`CREATE DATABASE ${demoDbName}`);
    console.log(`Đã tạo DB demo riêng ${demoDbName}.`);
  }
} finally {
  await adminClient.end();
}

const migrateRes = spawnSync(process.execPath, ['scripts/migrate.mjs'], {
  env: { ...process.env, DATABASE_URL: targetUrl },
  stdio: 'inherit',
  windowsHide: true,
});
if (migrateRes.status !== 0) {
  throw new Error('Chạy migration cho DB demo 12 tuần thất bại.');
}

const pool = new pg.Pool({ connectionString: targetUrl, max: 4 });
try {
  await seedDemo12Weeks(pool, { seed, refDate });

  const w12Monday = mondayOfWeek(refDate);
  const w1Monday = addDays(w12Monday, -77);
  const w4Monday = addDays(w1Monday, 21);
  const period12w = resolveReportPeriod(
    { preset: 'custom', from: w1Monday, to: refDate },
    new Date(`${refDate}T12:00:00+07:00`),
  );
  if (!period12w.ok) throw new Error(period12w.error);

  const exec = await getExecutiveReport(pool, {
    period: period12w.period,
    grain: 'week',
    referenceNow: new Date(`${refDate}T23:59:00+07:00`),
  });
  const ledger = await getInventoryLedgerReport(pool, {
    period: period12w.period,
    paginate: false,
    referenceNow: new Date(`${refDate}T23:59:00+07:00`),
  });

  const lns259 = ledger.rows.find(r => r.sku === 'LNS259');
  const lns246 = ledger.rows.find(r => r.sku === 'LNS246');
  console.log('\n=== HƯỚNG DẪN MỞ BỘ DỮ LIỆU MÔ PHỎNG 12 TUẦN (12 SKU PDF) ===');
  console.log(`• Lưu ý: Đây là dữ liệu mô phỏng gồm đủ 12 SKU trang 5 SDL_InternSWE_2026.pdf (seed=${seed}, ngày tham chiếu=${refDate}), lưu riêng ở DB ${demoDbName} (không ghi đè oms_sdl_demo).`);
  console.log(`• Giá VND là giá giả lập quy đổi từ giá USD/thùng trên catalogue PDF theo tỷ giá cố định 1 USD = ${SIMULATED_VND_PER_USD.toLocaleString('vi-VN')} VND.`);
  console.log(`• Khởi chạy web trỏ DB demo 12 tuần: npm run demo:12w:start`);
  console.log(`• Kỳ nên mở trên /bao-cao:`);
  console.log(`  1) 12 tuần (${w1Monday} → ${refDate}, Theo tuần): thấy đủ ${exec.kpis.soTotal} đơn bán (Bán sỉ ${exec.kpis.soWholesale} / Đơn sàn ${exec.kpis.soEcommerce}), tuần trống W4 (${w4Monday}), tuần cao điểm W8 & W10.`);
  console.log(`  2) Tháng trước (last_month): kiểm tra hóa đơn cuối tháng trước bị void ngày 01 tháng này vẫn giữ trong kỳ trước, trong khi hàng đợi "Hiện tại" giữ nguyên.`);
  console.log(`  3) Tuần này (this_week): xem số liệu mở và các chứng từ mới nhất trong ngày ${refDate}.`);
  console.log(`• Luồng Nhập theo thùng – Bán theo gói · LNS259 (Nui Meizan 400g · Thùng 12 gói → Gói): đầu=${lns259?.opening_h}, nhập=${lns259?.stock_in}, hoàn tốt=${lns259?.return_restock}, xuất=${lns259?.ship_out}, hủy kho=${lns259?.write_off}, cuối=${lns259?.closing_h} gói.`);
  console.log(`• LNS246 (Tương ớt Sriracha 830g · Thùng 12 chai → Chai): đầu=${lns246?.opening_h}, nhập=${lns246?.stock_in}, hoàn tốt=${lns246?.return_restock}, xuất=${lns246?.ship_out}, hủy kho=${lns246?.write_off}, cuối=${lns246?.closing_h} chai.`);
} finally {
  await pool.end();
}
