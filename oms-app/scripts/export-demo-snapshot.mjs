import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import pg from 'pg';
import { computeSnapshotChecksum } from '../lib/demo-reset/checksum.ts';
import { demoDbName as resolveDemoName, checkedDemoUrl } from './demo-12w-target.mjs';
import { assertJournalMatches } from './test-ledger.mjs';
import { resolveReportPeriod } from '../lib/reporting/period.ts';
import { getExecutiveReport, getInventoryLedgerReport } from '../lib/reporting/queries.ts';

export const SNAPSHOT_VERSION = 'demo-12w-catalog12-v2';
export const SCHEMA_VERSION = '005';
export const EXPECTED_SKUS = [
  'LNS217',
  'LNS233',
  'LNS246',
  'LNS247',
  'LNS259',
  'LNS260',
  'LNS264',
  'LNS269',
  'LNS274',
  'LNS_F2003',
  'LNS_F2014',
  'LNS_F2015',
];

export const OMS_TABLES_FORWARD = [
  'users',
  'customers',
  'suppliers',
  'products',
  'product_units',
  'sales_orders',
  'sales_order_items',
  'purchase_orders',
  'purchase_order_items',
  'goods_receipts',
  'goods_receipt_items',
  'invoices',
  'shipments',
  'shipment_items',
  'damage_records',
  'sales_returns',
  'sales_return_items',
  'inventory_balances',
  'stock_movements',
];

export const OMS_SEQUENCES = [
  'sales_order_code_seq',
  'invoice_code_seq',
  'shipment_code_seq',
  'purchase_order_code_seq',
  'goods_receipt_code_seq',
  'damage_record_code_seq',
  'sales_return_code_seq',
];

function pkForTable(table) {
  if (table === 'inventory_balances') return 'product_id';
  if (table === 'demo_seed_versions') return 'version';
  return 'id';
}

function normalizeCell(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'bigint') return val.toString();
  return val;
}

export { computeSnapshotChecksum };

async function main() {
  const demoDbName = resolveDemoName();
  let targetUrl = process.env.OMS_DEMO_DATABASE_URL || '';
  if (!targetUrl) {
    const credPath = resolve('.postgres/credentials.json');
    if (!existsSync(credPath)) {
      throw new Error('Chưa có .postgres/credentials.json và không có OMS_DEMO_DATABASE_URL.');
    }
    const creds = JSON.parse(readFileSync(credPath, 'utf8'));
    targetUrl = `postgresql://oms_demo:${encodeURIComponent(creds.password)}@127.0.0.1:${creds.port}/${demoDbName}`;
  }
  const checked = checkedDemoUrl(targetUrl, demoDbName);

  const pool = new pg.Pool({ connectionString: checked.href, max: 2 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const { rows: [dbRow] } = await client.query('SELECT current_database() AS db');
    assert.equal(dbRow.db, demoDbName);

    const { rows: migRows } = await client.query('SELECT version FROM schema_migrations ORDER BY version');
    const migVersions = migRows.map(r => r.version);
    for (const v of ['001', '002', '003', '004', '005']) {
      assert.ok(migVersions.includes(v), `Thiếu migration ${v} trên ${demoDbName}`);
    }

    const { rows: publicTables } = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const expectedAllTables = new Set([...OMS_TABLES_FORWARD, 'demo_seed_versions', 'schema_migrations']);
    for (const { tablename } of publicTables) {
      assert.ok(expectedAllTables.has(tablename), `Phát hiện bảng ngoài allowlist: ${tablename}`);
    }

    const { rows: skuRows } = await client.query('SELECT sku FROM products ORDER BY sku');
    const actualSkus = skuRows.map(r => r.sku);
    assert.deepEqual(actualSkus, [...EXPECTED_SKUS].sort(), 'Danh sách SKU không khớp 12 SKU chuẩn PDF.');
    assert.ok(!actualSkus.some(s => s.startsWith('TST-') || s === 'S-NUOC'));

    const columns = {};
    const tables = {};
    const rowCounts = {};

    for (const table of OMS_TABLES_FORWARD) {
      const { rows: colRows } = await client.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position ASC`,
        [table],
      );
      const colNames = colRows.map(c => c.column_name);
      assert.ok(colNames.length > 0, `Không đọc được cột cho bảng ${table}`);
      columns[table] = colNames;

      const pk = pkForTable(table);
      const colSql = colNames.map(c => `"${c}"`).join(', ');
      const { rows } = await client.query(`SELECT ${colSql} FROM "${table}" ORDER BY "${pk}" ASC`);
      tables[table] = rows.map(row => {
        const out = {};
        for (const col of colNames) {
          out[col] = normalizeCell(row[col]);
        }
        return out;
      });
      rowCounts[table] = tables[table].length;
    }

    const { rows: seedCols } = await client.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'demo_seed_versions'
       ORDER BY ordinal_position ASC`,
    );
    const seedColNames = seedCols.map(c => c.column_name);
    columns.demo_seed_versions = seedColNames;
    const { rows: seedRows } = await client.query(
      `SELECT ${seedColNames.map(c => `"${c}"`).join(', ')} FROM demo_seed_versions ORDER BY version ASC`,
    );
    const demoSeedVersions = seedRows.map(row => {
      const out = {};
      for (const col of seedColNames) out[col] = normalizeCell(row[col]);
      return out;
    });
    assert.ok(demoSeedVersions.some(v => v.version === SNAPSHOT_VERSION), `Thiếu marker ${SNAPSHOT_VERSION}`);
    rowCounts.demo_seed_versions = demoSeedVersions.length;

    const sequences = {};
    for (const seqName of OMS_SEQUENCES) {
      const { rows: [seqRow] } = await client.query(
        `SELECT last_value::text AS last_value, is_called FROM "public"."${seqName}"`,
      );
      assert.ok(seqRow, `Không tìm thấy sequence ${seqName}`);
      const lastVal = Number(seqRow.last_value);
      const isCalled = Boolean(seqRow.is_called);
      const nextVal = isCalled ? lastVal + 1 : lastVal;
      sequences[seqName] = { last_value: lastVal, is_called: isCalled, next_val: nextVal };
    }

    const { rows: pendingPos } = await client.query(
      `SELECT id, po_code
       FROM purchase_orders
       WHERE status = 'PENDING_APPROVAL' AND approved_by IS NULL AND sent_at IS NULL
       ORDER BY created_at ASC, po_code ASC`,
    );
    assert.equal(pendingPos.length, 2, 'Kỳ vọng đúng 2 PO chờ duyệt trong mẫu gốc.');

    await assertJournalMatches(client);
    await client.query('COMMIT');

    // Run reporting invariants using read-only snapshot pool
    const periodRes = resolveReportPeriod(
      { preset: 'custom', from: '2026-09-21', to: '2026-12-09' },
      new Date('2026-12-09T12:00:00+07:00'),
    );
    assert.ok(periodRes.ok);
    const exec = await getExecutiveReport(pool, {
      period: periodRes.period,
      grain: 'week',
      referenceNow: new Date('2026-12-09T23:59:00+07:00'),
    });
    assert.equal(exec.kpis.soTotal, 38);
    assert.equal(exec.kpis.soWholesale, 20);
    assert.equal(exec.kpis.soEcommerce, 18);

    const ledger = await getInventoryLedgerReport(pool, {
      period: periodRes.period,
      q: 'LNS259',
      paginate: false,
      referenceNow: new Date('2026-12-09T23:59:00+07:00'),
    });
    const lns259 = ledger.rows.find(r => r.sku === 'LNS259');
    assert.ok(lns259);
    assert.deepEqual(
      {
        opening_h: lns259.opening_h,
        stock_in: lns259.stock_in,
        return_restock: lns259.return_restock,
        ship_out: lns259.ship_out,
        write_off: lns259.write_off,
        closing_h: lns259.closing_h,
      },
      { opening_h: 24, stock_in: 108, return_restock: 2, ship_out: 59, write_off: 2, closing_h: 73 },
    );

    const payload = {
      version: SNAPSHOT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      seed: 20261209,
      refDate: '2026-12-09',
      demoPeriod: { from: '2026-09-21', to: '2026-12-09', grain: 'week' },
      tableOrder: OMS_TABLES_FORWARD,
      columns,
      rowCounts,
      pendingPoManifest: pendingPos,
      sequences,
      demoSeedVersions,
      tables,
    };
    const checksum = computeSnapshotChecksum(payload);
    const fullSnapshot = { checksum, ...payload };

    const outPath = resolve(`db/snapshots/${SNAPSHOT_VERSION}.json`);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(fullSnapshot, null, 2) + '\n', 'utf8');

    console.log(`Exported ${SNAPSHOT_VERSION} to ${outPath}`);
    console.log(`Checksum: ${checksum}`);
    console.log(`Pending POs: ${pendingPos.map(p => `${p.po_code}(${p.id})`).join(', ')}`);
    console.log(`Total OMS rows: ${Object.values(rowCounts).reduce((a, b) => a + b, 0)}`);
    console.log(`Verified: 12 SKUs, 38 SO (20 W / 18 E), LNS259 = 24+108+2-59-2 = 73`);
  } finally {
    client.release();
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll('\\', '/')}` || process.argv[1]?.endsWith('export-demo-snapshot.mjs')) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
