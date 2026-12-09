import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { connectTestDb, testDbTarget, verifyTestDb } from './test-db-target.mjs';
import { assertJournalMatches } from './test-ledger.mjs';
import {
  cancelSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
} from '../lib/sales-dispatch.ts';
import {
  approvePurchaseOrder,
  createPurchaseOrder,
  receiveGoodsReceipt,
  sendPurchaseOrder,
  submitPurchaseOrder,
} from '../lib/purchasing.ts';
import {
  createDamageRecord,
  createSalesReturn,
  writeOffDamageRecord,
  writeOffSalesReturnDamaged,
} from '../lib/returns-damage.ts';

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
  for (const table of [
    'users',
    'customers',
    'suppliers',
    'products',
    'product_units',
    'sales_orders',
    'sales_order_items',
    'invoices',
    'shipments',
    'shipment_items',
    'purchase_orders',
    'purchase_order_items',
    'goods_receipts',
    'goods_receipt_items',
    'inventory_balances',
    'stock_movements',
  ]) {
    const { rows } = await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`);
    out[table] = rows;
  }
  return out;
}

const [phase] = process.argv.slice(2);
const target = testDbTarget();
const db = await connectTestDb();
const pool = new pg.Pool({ connectionString: target.connectionString, max: 1, onConnect: client => verifyTestDb(client, target) });

try {
  if (phase === 'm5') {
    assert.equal((await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rowCount, 0);
    await applyPrefix(db, 4);
  } else if (phase === 'fixture') {
    const { rows: [fixture] } = await db.query(`SELECT
      (SELECT id FROM customers LIMIT 1) AS customer_id,
      (SELECT id FROM suppliers LIMIT 1) AS supplier_id,
      (SELECT u.id FROM product_units u JOIN products p ON p.id = u.product_id
        WHERE p.sku = 'S-NUOC' AND u.base_qty_per_unit = 1) AS snuoc_unit,
      (SELECT u.id FROM product_units u JOIN products p ON p.id = u.product_id
        WHERE p.sku = 'C-A' AND u.base_qty_per_unit = 1) AS ca_unit,
      (SELECT u.id FROM product_units u JOIN products p ON p.id = u.product_id
        WHERE p.sku = 'P-A' AND u.base_qty_per_unit = 1) AS pa_unit`);

    // 1. Đơn đã xuất thực của M5 trên S-NUOC (sẽ dùng test R1/R2 sau nâng cấp)
    const shippedOrder = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: fixture.customer_id,
      shipToAddress: 'M5 Upgrade Ship',
      billToAddress: 'M5 Upgrade Bill',
      items: [{ productUnitId: fixture.snuoc_unit, inputQty: 3 }],
    });
    assert.equal((await confirmSalesOrder(pool, 'SALES', shippedOrder.orderId)).ok, true);
    await startPackingOrder(pool, 'WAREHOUSE', shippedOrder.orderId);
    await dispatchSalesOrder(pool, 'WAREHOUSE', shippedOrder.orderId, { carrierMethod: 'Xe tải M5' });

    // 2. Đơn hủy trước xuất (invoice VOID) trên C-A
    const cancelledOrder = await createDraftOrder(pool, 'SALES', {
      channel: 'ECOMMERCE',
      externalOrderRef: 'M5-UPG-CANCEL',
      customerId: fixture.customer_id,
      shipToAddress: 'M5 Cancel',
      billToAddress: 'M5 Cancel',
      items: [{ productUnitId: fixture.ca_unit, inputQty: 2 }],
    });
    assert.equal((await confirmSalesOrder(pool, 'SALES', cancelledOrder.orderId)).ok, true);
    await startPackingOrder(pool, 'WAREHOUSE', cancelledOrder.orderId);
    await cancelSalesOrder(pool, 'SALES', cancelledOrder.orderId);

    // 3. PO nhận 2 đợt trên P-A
    const po = await createPurchaseOrder(pool, 'WAREHOUSE', {
      supplierId: fixture.supplier_id,
      reason: 'M5 Upgrade PO',
      items: [{ productUnitId: fixture.pa_unit, inputQty: 5 }],
    });
    await submitPurchaseOrder(pool, 'WAREHOUSE', po.poId);
    await approvePurchaseOrder(pool, 'MANAGER', po.poId);
    await sendPurchaseOrder(pool, 'WAREHOUSE', po.poId);
    const { rows: [poLine] } = await db.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [po.poId]);
    await receiveGoodsReceipt(pool, 'WAREHOUSE', po.poId, {
      items: [{ poItemId: poLine.id, receivedUnitId: fixture.pa_unit, inputQty: 2 }],
    });
    await receiveGoodsReceipt(pool, 'WAREHOUSE', po.poId, {
      items: [{ poItemId: poLine.id, receivedUnitId: fixture.pa_unit, inputQty: 1 }],
    });

    await db.query('CREATE TABLE m6_upgrade_snapshot (state jsonb NOT NULL)');
    await db.query('INSERT INTO m6_upgrade_snapshot VALUES ($1)', [await snapshot(db)]);
    await assertJournalMatches(db);
  } else {
    assert.equal(phase, 'verify');
    assert.deepEqual(
      (await db.query('SELECT version FROM schema_migrations ORDER BY version')).rows.map(r => r.version),
      ['001', '002', '003', '004', '005', '006'],
    );
    const { rows: [{ state }] } = await db.query('SELECT state FROM m6_upgrade_snapshot');
    assert.deepEqual(await snapshot(db), state, 'Nâng cấp 005 làm biến đổi dữ liệu bảng cũ M5!');

    // Thực thi M6 trên dữ liệu vừa nâng cấp từ M5 (trả hàng cho shipment M5 + hủy kho chính trên C-A)
    const { rows: [shpItem] } = await db.query(
      `SELECT shp.id AS shipment_id, si.id AS shipment_item_id
       FROM shipments shp
       JOIN shipment_items si ON si.shipment_id = shp.id
       ORDER BY shp.dispatched_at ASC LIMIT 1`,
    );
    const ret1 = await createSalesReturn(pool, 'WAREHOUSE', shpItem.shipment_id, {
      note: 'Trả trên đơn nâng cấp từ M5',
      items: [{ shipmentItemId: shpItem.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 1, reason: 'Móp chai' }],
    });
    assert.equal(ret1.returnCode, 'RET-0001');
    await writeOffSalesReturnDamaged(pool, 'MANAGER', ret1.returnId, 'Tất toán khu hoàn M5->M6');

    const { rows: [ca] } = await db.query("SELECT id FROM products WHERE sku = 'C-A'");
    const dmg1 = await createDamageRecord(pool, 'WAREHOUSE', {
      productId: ca.id,
      qtyBase: 1,
      reason: 'Hỏng sau nâng cấp',
    });
    assert.equal(dmg1.damageCode, 'DMG-0001');
    await writeOffDamageRecord(pool, 'MANAGER', dmg1.damageId, 'Duyệt hủy sau nâng cấp');

    // Kiểm tra mã RET/DMG vượt mốc 9999 không bị cắt hay trùng
    await db.query("SELECT setval('damage_record_code_seq', 9998, true), setval('sales_return_code_seq', 9998, true)");
    const dmg9999 = await createDamageRecord(pool, 'WAREHOUSE', { productId: ca.id, qtyBase: 1, reason: 'Test 9999' });
    const dmg10000 = await createDamageRecord(pool, 'WAREHOUSE', { productId: ca.id, qtyBase: 1, reason: 'Test 10000' });
    assert.equal(dmg9999.damageCode, 'DMG-9999');
    assert.equal(dmg10000.damageCode, 'DMG-10000');

    await assertJournalMatches(db);
    console.log(`PASS M6 Upgrade: 16 bảng M5 không đổi sau 005; sinh ${ret1.returnCode}, ${dmg1.damageCode}, ${dmg9999.damageCode}, ${dmg10000.damageCode}.`);
  }
} finally {
  await pool.end();
  await db.end();
}
