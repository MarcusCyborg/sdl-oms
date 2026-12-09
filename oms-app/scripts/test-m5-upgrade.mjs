import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { connectTestDb, testDbTarget, verifyTestDb } from './test-db-target.mjs';
import { assertJournalMatches } from './test-ledger.mjs';
import { createDraftOrder, confirmSalesOrder, startPackingOrder, dispatchSalesOrder } from '../lib/sales-dispatch.ts';
import { createPurchaseOrder, submitPurchaseOrder, approvePurchaseOrder, sendPurchaseOrder, receiveGoodsReceipt } from '../lib/purchasing.ts';

const migrations = new URL('../db/migrations/', import.meta.url);

async function applyPrefix(db, through) {
  const files = (await readdir(migrations)).filter(file => /^\d{3}_.+\.sql$/.test(file)).sort();
  await db.query('BEGIN');
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const file of files.filter(file => Number(file.slice(0, 3)) <= through)) {
      const sql = (await readFile(new URL(file, migrations), 'utf8')).replaceAll('\r\n', '\n');
      const version = file.slice(0, 3);
      const checksum = createHash('sha256').update(sql).digest('hex');
      const { rows: [previous] } = await db.query('SELECT checksum FROM schema_migrations WHERE version = $1', [version]);
      if (previous) {
        assert.equal(previous.checksum, checksum);
        continue;
      }
      await db.query(sql);
      await db.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [version, checksum]);
    }
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
}

async function snapshot(db) {
  const out = {};
  for (const table of ['sales_orders', 'sales_order_items', 'invoices', 'shipments', 'shipment_items',
    'purchase_orders', 'purchase_order_items', 'goods_receipts', 'goods_receipt_items', 'inventory_balances', 'stock_movements']) {
    const columns = table === 'purchase_orders' ? " - 'reason' - 'review_note' - 'approved_at'"
      : table === 'goods_receipts' ? " - 'idempotency_key'" : '';
    const { rows } = await db.query(`SELECT to_jsonb(t)${columns} AS row FROM ${table} t ORDER BY 1`);
    out[table] = rows;
  }
  return out;
}

const [phase] = process.argv.slice(2);
const target = testDbTarget();
const db = await connectTestDb();
const pool = new pg.Pool({ connectionString: target.connectionString, max: 1, onConnect: client => verifyTestDb(client, target) });
try {
  if (phase === 'm4') {
    assert.equal((await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rowCount, 0);
    await applyPrefix(db, 2);
  } else if (phase === 'fixture') {
    const { rows: [fixture] } = await db.query(`SELECT
      (SELECT id FROM customers LIMIT 1) AS customer_id,
      (SELECT u.id FROM product_units u JOIN products p ON p.id = u.product_id
        WHERE p.sku = 'S-NUOC' AND u.base_qty_per_unit = 1) AS unit_id`);
    const sale = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE', customerId: fixture.customer_id, shipToAddress: 'M4', billToAddress: 'M4',
      items: [{ productUnitId: fixture.unit_id, inputQty: 2 }],
    });
    assert.equal((await confirmSalesOrder(pool, 'SALES', sale.orderId)).ok, true);
    await startPackingOrder(pool, 'WAREHOUSE', sale.orderId);
    await dispatchSalesOrder(pool, 'WAREHOUSE', sale.orderId, { carrierMethod: 'M4' });
    // Use two M4 openings: keep S-NUOC OPEN codes and give the other opening its valid legacy numeric codes.
    assert.equal((await db.query("UPDATE purchase_orders SET po_code = 'PO-0001' WHERE po_code = 'PO-OPEN-M4-S'")).rowCount, 1);
    assert.equal((await db.query("UPDATE goods_receipts SET receipt_code = 'GR-0001' WHERE receipt_code = 'GR-OPEN-M4-S'")).rowCount, 1);
    await db.query('CREATE TABLE m5_upgrade_snapshot (state jsonb NOT NULL)');
    await db.query('INSERT INTO m5_upgrade_snapshot VALUES ($1)', [await snapshot(db)]);
    await assertJournalMatches(db);
  } else if (phase === 'ahead') {
    await applyPrefix(db, 3);
    await db.query("SELECT setval('purchase_order_code_seq', 9998, true), setval('goods_receipt_code_seq', 9998, true)");
  } else {
    assert.ok(['verify', 'verify-ahead'].includes(phase));
    const files = (await readdir(migrations)).filter(file => /^\d{3}_.+\.sql$/.test(file)).sort();
    const expected = await Promise.all(files.map(async file => {
      const sql = (await readFile(new URL(file, migrations), 'utf8')).replaceAll('\r\n', '\n');
      return { version: file.slice(0, 3), checksum: createHash('sha256').update(sql).digest('hex') };
    }));
    assert.deepEqual(expected.slice(0, 4).map(row => row.version), ['001', '002', '003', '004']);
    assert.deepEqual((await db.query('SELECT version, checksum FROM schema_migrations ORDER BY version')).rows, expected);
    const { rows: [{ state }] } = await db.query('SELECT state FROM m5_upgrade_snapshot');
    assert.deepEqual(await snapshot(db), state);
    const { rows: [fixture] } = await db.query(`SELECT
      (SELECT id FROM suppliers LIMIT 1) AS supplier_id,
      (SELECT u.id FROM product_units u JOIN products p ON p.id = u.product_id
        WHERE p.sku = 'S-NUOC' AND u.base_qty_per_unit = 1) AS unit_id`);
    async function newDocuments() {
      const po = await createPurchaseOrder(pool, 'WAREHOUSE', {
        supplierId: fixture.supplier_id, items: [{ productUnitId: fixture.unit_id, inputQty: 1 }],
      });
      await submitPurchaseOrder(pool, 'WAREHOUSE', po.poId);
      await approvePurchaseOrder(pool, 'MANAGER', po.poId);
      await sendPurchaseOrder(pool, 'WAREHOUSE', po.poId);
      const { rows: [line] } = await db.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [po.poId]);
      const gr = await receiveGoodsReceipt(pool, 'WAREHOUSE', po.poId, {
        items: [{ poItemId: line.id, receivedUnitId: fixture.unit_id, inputQty: 1 }],
      });
      assert.equal(gr.poStatus, 'CLOSED');
      return [po.poCode, gr.receiptCode];
    }
    const actual = [await newDocuments(), await newDocuments()];
    assert.deepEqual(actual, phase === 'verify'
      ? [['PO-0002', 'GR-0002'], ['PO-0003', 'GR-0003']]
      : [['PO-9999', 'GR-9999'], ['PO-10000', 'GR-10000']]);
    await assertJournalMatches(db);
    console.log(`PASS M5-03 ${phase}: 11 bảng M4 không đổi khi migrate; mã ghi lần đầu và lần kế: ${JSON.stringify(actual)}.`);
  }
} finally {
  await pool.end();
  await db.end();
}
