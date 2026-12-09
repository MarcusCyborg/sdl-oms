import { withTransaction } from '../scripts/connect.mjs';
import { connectTestDb } from '../scripts/test-db-target.mjs';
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
import {
  cancelSalesOrder,
  completeSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
} from '../lib/sales-dispatch.ts';
import { toVnDateString } from '../lib/reporting/period.ts';

const version = 'reports-test-001';

async function stampOrder(pool, orderId, createdAt, confirmedAt) {
  await pool.query(
    'UPDATE sales_orders SET created_at = $2, confirmed_at = COALESCE($3, confirmed_at) WHERE id = $1',
    [orderId, createdAt, confirmedAt ?? null],
  );
  if (confirmedAt) {
    await pool.query('UPDATE invoices SET issued_at = $2 WHERE sales_order_id = $1', [orderId, confirmedAt]);
    await pool.query(
      "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SALES_ORDER' AND ref_id = $1 AND movement_type = 'RESERVE'",
      [orderId, confirmedAt],
    );
  }
}

async function stampVoid(pool, orderId, voidedAt) {
  await pool.query("UPDATE invoices SET voided_at = $2 WHERE sales_order_id = $1 AND status = 'VOID'", [orderId, voidedAt]);
  await pool.query(
    "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SALES_ORDER' AND ref_id = $1 AND movement_type = 'RELEASE'",
    [orderId, voidedAt],
  );
}

async function stampShipment(pool, shipmentCode, ts) {
  const { rows: [s] } = await pool.query('UPDATE shipments SET dispatched_at = $2 WHERE shipment_code = $1 RETURNING id', [shipmentCode, ts]);
  await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SHIPMENT' AND ref_id = $1", [s.id, ts]);
  return s.id;
}

async function stampPoAndReceipts(pool, poId, ts) {
  await pool.query('UPDATE purchase_orders SET created_at = $2, approved_at = $2, sent_at = $2, closed_at = COALESCE(closed_at, $2) WHERE id = $1', [poId, ts]);
  const { rows: grs } = await pool.query('UPDATE goods_receipts SET received_at = $2 WHERE purchase_order_id = $1 RETURNING id', [poId, ts]);
  for (const gr of grs) {
    await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'GOODS_RECEIPT' AND ref_id = $1", [gr.id, ts]);
  }
}

const client = await connectTestDb();
let pool = null;
try {
  await withTransaction(client, async () => {
    await client.query('SELECT pg_advisory_xact_lock(55332, 14)');
    await client.query('CREATE TABLE IF NOT EXISTS demo_seed_versions (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const existing = await client.query('SELECT 1 FROM demo_seed_versions WHERE version = $1', [version]);
    if (existing.rowCount) {
      console.log(`${version} đã áp dụng.`);
      return;
    }

    const { rows: users } = await client.query('SELECT id, role FROM users');
    const actors = Object.fromEntries(users.map(u => [u.role, u.id]));
    if (!actors.MANAGER || !actors.SALES || !actors.WAREHOUSE) {
      throw new Error('Cần chạy db:seed trước khi seed reports test.');
    }
  });
} finally {
  await client.end();
}

const pgMod = (await import('pg')).default;
const { testDbTarget, verifyTestDb } = await import('../scripts/test-db-target.mjs');
const target = testDbTarget();
pool = new pgMod.Pool({ connectionString: target.connectionString, onConnect: c => verifyTestDb(c, target), max: 4 });

try {
  const { rows: existingSeed } = await pool.query('SELECT 1 FROM demo_seed_versions WHERE version = $1', [version]);
  if (existingSeed.length === 0) {
    const { rows: [customer] } = await pool.query('SELECT id, default_ship_to, default_bill_to FROM customers ORDER BY name LIMIT 1');
    const { rows: [supplier] } = await pool.query('SELECT id FROM suppliers ORDER BY name LIMIT 1');

    const skuSpecs = [
      { sku: 'TST-A', name: 'Nước test A, có dấu phẩy', unit: 'BOTTLE', unitName: 'Chai', price: 100000, reorder: 3 },
      { sku: 'TST-B', name: 'Trà gói test B', unit: 'PACK', unitName: 'Gói', price: 50000, reorder: 2 },
      { sku: 'TST-STILL', name: 'Sản phẩm đứng yên', unit: 'BOTTLE', unitName: 'Chai', price: 30000, reorder: 2 },
      { sku: 'TST-ZERO', name: 'Sản phẩm bằng không', unit: 'BOTTLE', unitName: 'Chai', price: 20000, reorder: 0 },
      { sku: 'TST-CSV', name: '=SUM(A1), "Báo cáo"\nDòng 2', unit: 'BOTTLE', unitName: 'Chai', price: 10000, reorder: 1 },
      { sku: 'TST-INV', name: 'Sản phẩm kiểm hóa đơn', unit: 'BOTTLE', unitName: 'Chai', price: 100000, reorder: 5 },
      { sku: 'TST-BLK1', name: 'Sản phẩm chặn dòng 1', unit: 'BOTTLE', unitName: 'Chai', price: 15000, reorder: 2 },
      { sku: 'TST-BLK2', name: 'Sản phẩm chặn dòng 2', unit: 'BOTTLE', unitName: 'Chai', price: 15000, reorder: 2 },
      { sku: 'TST-SAME', name: 'Sản phẩm cộng dồn nhiều dòng', unit: 'BOTTLE', unitName: 'Chai', price: 15000, reorder: 2 },
      { sku: 'TST-READY', name: 'Sản phẩm 31 nháp đủ tồn', unit: 'BOTTLE', unitName: 'Chai', price: 12000, reorder: 5 },
      { sku: 'TST-RET', name: 'Sản phẩm hoàn hỏng chờ duyệt', unit: 'BOTTLE', unitName: 'Chai', price: 12000, reorder: 2 },
    ];

    const skus = new Map();
    for (const s of skuSpecs) {
      const { rows: [prod] } = await pool.query(
        'INSERT INTO products (sku, name, base_unit, reorder_point, is_active) VALUES ($1, $2, $3, $4, true) RETURNING id',
        [s.sku, s.name, s.unit, s.reorder],
      );
      const { rows: [pu] } = await pool.query(
        'INSERT INTO product_units (product_id, unit_name, base_qty_per_unit, catalogue_price) VALUES ($1, $2, 1, $3) RETURNING id',
        [prod.id, s.unitName, s.price],
      );
      await pool.query('INSERT INTO inventory_balances (product_id) VALUES ($1)', [prod.id]);
      skus.set(s.sku, { id: prod.id, unitId: pu.id });
    }

    async function seedOpening(skuKey, qtyVal, ts) {
      const info = skus.get(skuKey);
      const po = await createPurchaseOrder(pool, 'WAREHOUSE', {
        supplierId: supplier.id,
        reason: `Mở đầu kỳ ${skuKey}`,
        items: [{ productUnitId: info.unitId, inputQty: qtyVal }],
      });
      await submitPurchaseOrder(pool, 'WAREHOUSE', po.poId);
      await approvePurchaseOrder(pool, 'MANAGER', po.poId);
      await sendPurchaseOrder(pool, 'WAREHOUSE', po.poId);
      const { rows: [line] } = await pool.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [po.poId]);
      await receiveGoodsReceipt(pool, 'WAREHOUSE', po.poId, {
        items: [{ poItemId: line.id, receivedUnitId: info.unitId, inputQty: qtyVal }],
      });
      await stampPoAndReceipts(pool, po.poId, ts);
    }

    // Pre-Nov openings (2026-10-20)
    await seedOpening('TST-A', 10, new Date('2026-10-20T09:00:00+07:00'));
    await seedOpening('TST-B', 3, new Date('2026-10-20T09:10:00+07:00'));
    await seedOpening('TST-STILL', 8, new Date('2026-10-20T09:20:00+07:00'));
    await pool.query("UPDATE products SET is_active = false WHERE sku = 'TST-STILL'");
    await seedOpening('TST-CSV', 2, new Date('2026-10-20T09:30:00+07:00'));
    await seedOpening('TST-INV', 50, new Date('2026-10-20T09:40:00+07:00'));

    // Dec 2 openings for queue SKUs (never pollute Nov or Dec 1)
    await seedOpening('TST-BLK1', 5, new Date('2026-12-02T08:00:00+07:00'));
    await seedOpening('TST-BLK2', 5, new Date('2026-12-02T08:05:00+07:00'));
    await seedOpening('TST-SAME', 5, new Date('2026-12-02T08:10:00+07:00'));
    await seedOpening('TST-READY', 100, new Date('2026-12-02T08:15:00+07:00'));
    await seedOpening('TST-RET', 6, new Date('2026-12-02T08:20:00+07:00'));

    // --- November hand-calculated operations ---
    // 1) TST-A: 1 PO received in 2 GRs (4 + 2 = 6)
    {
      const poA = await createPurchaseOrder(pool, 'WAREHOUSE', {
        supplierId: supplier.id,
        reason: 'Nhập TST-A 2 đợt tháng 11',
        items: [{ productUnitId: skus.get('TST-A').unitId, inputQty: 6 }],
      });
      await submitPurchaseOrder(pool, 'WAREHOUSE', poA.poId);
      await approvePurchaseOrder(pool, 'MANAGER', poA.poId);
      await sendPurchaseOrder(pool, 'WAREHOUSE', poA.poId);
      await pool.query(
        'UPDATE purchase_orders SET created_at = $2, approved_at = $2, sent_at = $2 WHERE id = $1',
        [poA.poId, new Date('2026-11-04T09:00:00+07:00')],
      );
      const { rows: [poLineA] } = await pool.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [poA.poId]);
      const gr1 = await receiveGoodsReceipt(pool, 'WAREHOUSE', poA.poId, {
        note: 'Đợt 1 TST-A',
        items: [{ poItemId: poLineA.id, receivedUnitId: skus.get('TST-A').unitId, inputQty: 4 }],
      });
      await pool.query('UPDATE goods_receipts SET received_at = $2 WHERE id = $1', [gr1.receiptId, new Date('2026-11-05T10:00:00+07:00')]);
      await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'GOODS_RECEIPT' AND ref_id = $1", [gr1.receiptId, new Date('2026-11-05T10:00:00+07:00')]);

      const gr2 = await receiveGoodsReceipt(pool, 'WAREHOUSE', poA.poId, {
        note: 'Đợt 2 TST-A',
        items: [{ poItemId: poLineA.id, receivedUnitId: skus.get('TST-A').unitId, inputQty: 2 }],
      });
      await pool.query('UPDATE goods_receipts SET received_at = $2 WHERE id = $1', [gr2.receiptId, new Date('2026-11-08T10:00:00+07:00')]);
      await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'GOODS_RECEIPT' AND ref_id = $1", [gr2.receiptId, new Date('2026-11-08T10:00:00+07:00')]);
      await pool.query('UPDATE purchase_orders SET closed_at = $2 WHERE id = $1', [poA.poId, new Date('2026-11-08T10:00:00+07:00')]);
    }

    // 2) TST-B: +3 gói in Nov
    {
      const poB = await createPurchaseOrder(pool, 'WAREHOUSE', {
        supplierId: supplier.id,
        reason: 'Nhập TST-B tháng 11',
        items: [{ productUnitId: skus.get('TST-B').unitId, inputQty: 3 }],
      });
      await submitPurchaseOrder(pool, 'WAREHOUSE', poB.poId);
      await approvePurchaseOrder(pool, 'MANAGER', poB.poId);
      await sendPurchaseOrder(pool, 'WAREHOUSE', poB.poId);
      const { rows: [poLineB] } = await pool.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [poB.poId]);
      await receiveGoodsReceipt(pool, 'WAREHOUSE', poB.poId, {
        items: [{ poItemId: poLineB.id, receivedUnitId: skus.get('TST-B').unitId, inputQty: 3 }],
      });
      await stampPoAndReceipts(pool, poB.poId, new Date('2026-11-11T10:00:00+07:00'));
    }

    // 3) TST-A: WHOLESALE SO 4 chai (400.000đ), dispatch, return 1 sellable + 1 damaged + settle D=1
    {
      const soA = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-A').unitId, inputQty: 4 }],
      });
      await confirmSalesOrder(pool, 'SALES', soA.orderId);
      await stampOrder(pool, soA.orderId, new Date('2026-11-10T09:00:00+07:00'), new Date('2026-11-10T10:00:00+07:00'));
      await startPackingOrder(pool, 'WAREHOUSE', soA.orderId);
      const shpA = await dispatchSalesOrder(pool, 'WAREHOUSE', soA.orderId, { carrierMethod: 'Xe tải' });
      const shpId = await stampShipment(pool, shpA.shipmentCode, new Date('2026-11-10T16:00:00+07:00'));
      await completeSalesOrder(pool, 'WAREHOUSE', soA.orderId);

      const { rows: [shipLine] } = await pool.query('SELECT id FROM shipment_items WHERE shipment_id = $1', [shpId]);
      const retA = await createSalesReturn(pool, 'WAREHOUSE', shpId, {
        items: [{ shipmentItemId: shipLine.id, sellableBaseQty: 1, damagedBaseQty: 1, reason: 'Trả 1 tốt 1 hỏng' }],
      });
      await pool.query('UPDATE sales_returns SET created_at = $2 WHERE id = $1', [retA.returnId, new Date('2026-11-12T10:00:00+07:00')]);
      await pool.query(
        "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SALES_RETURN' AND ref_id = $1 AND movement_type IN ('RETURN_RESTOCK', 'RETURN_DAMAGED')",
        [retA.returnId, new Date('2026-11-12T10:00:00+07:00')],
      );
      await writeOffSalesReturnDamaged(pool, 'MANAGER', retA.returnId, 'Tất toán 1 chai hoàn hỏng');
      await pool.query('UPDATE sales_returns SET damaged_written_off_at = $2 WHERE id = $1', [retA.returnId, new Date('2026-11-13T10:00:00+07:00')]);
      await pool.query(
        "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SALES_RETURN' AND ref_id = $1 AND movement_type = 'WRITE_OFF'",
        [retA.returnId, new Date('2026-11-13T10:00:00+07:00')],
      );
    }

    // 4) TST-A: Quarantine 2 & Write-off 2 in Nov -> ON_HAND closing = 10 + 6 + 1 - 4 - 2 = 11!
    {
      const dmgA = await createDamageRecord(pool, 'WAREHOUSE', {
        productId: skus.get('TST-A').id,
        qtyBase: 2,
        reason: 'Hỏng 2 chai TST-A trong kho',
      });
      await pool.query('UPDATE damage_records SET created_at = $2 WHERE id = $1', [dmgA.damageId, new Date('2026-11-14T10:00:00+07:00')]);
      await pool.query(
        "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'DAMAGE_RECORD' AND ref_id = $1 AND movement_type = 'QUARANTINE'",
        [dmgA.damageId, new Date('2026-11-14T10:00:00+07:00')],
      );
      await writeOffDamageRecord(pool, 'MANAGER', dmgA.damageId, 'Duyệt hủy 2 chai TST-A');
      await pool.query('UPDATE damage_records SET resolved_at = $2 WHERE id = $1', [dmgA.damageId, new Date('2026-11-15T10:00:00+07:00')]);
      await pool.query(
        "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'DAMAGE_RECORD' AND ref_id = $1 AND movement_type = 'WRITE_OFF'",
        [dmgA.damageId, new Date('2026-11-15T10:00:00+07:00')],
      );
    }

    // 5) Invoice & VN timezone boundary orders on TST-INV
    {
      // 2026-11-01 00:30+07 (2026-10-31 17:30Z): 100.000đ WHOLESALE
      const novEarly = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-INV').unitId, inputQty: 1 }],
      });
      await confirmSalesOrder(pool, 'SALES', novEarly.orderId);
      await stampOrder(pool, novEarly.orderId, new Date('2026-11-01T00:30:00+07:00'), new Date('2026-11-01T00:30:00+07:00'));

      // 2026-11-15 issued, 2026-11-20 voided: 200.000đ WHOLESALE -> 0 in Nov
      const novVoid = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-INV').unitId, inputQty: 2 }],
      });
      await confirmSalesOrder(pool, 'SALES', novVoid.orderId);
      await stampOrder(pool, novVoid.orderId, new Date('2026-11-15T10:00:00+07:00'), new Date('2026-11-15T10:00:00+07:00'));
      await cancelSalesOrder(pool, 'SALES', novVoid.orderId);
      await stampVoid(pool, novVoid.orderId, new Date('2026-11-20T10:00:00+07:00'));

      // 2026-11-30 23:59:59.900+07 issued, 2026-12-01 00:00:01+07 voided: 500.000đ ECOMMERCE -> 500.000đ in Nov, 0 in Dec
      const novCross = await createDraftOrder(pool, 'SALES', {
        channel: 'ECOMMERCE',
        externalOrderRef: 'TM-NOV-500K',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-INV').unitId, inputQty: 5 }],
      });
      await confirmSalesOrder(pool, 'SALES', novCross.orderId);
      await stampOrder(pool, novCross.orderId, new Date('2026-11-30T23:59:59.900+07:00'), new Date('2026-11-30T23:59:59.900+07:00'));
      await cancelSalesOrder(pool, 'SALES', novCross.orderId);
      await stampVoid(pool, novCross.orderId, new Date('2026-12-01T00:00:01.000+07:00'));

      // 2026-12-01 00:00:00+07 (2026-11-30 17:00Z): 150.000đ ECOMMERCE -> 0 in Nov, 150.000đ in Dec 1
      const decEarly = await createDraftOrder(pool, 'SALES', {
        channel: 'ECOMMERCE',
        externalOrderRef: 'TM-DEC-150K',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-INV').unitId, inputQty: 1, pricePerInputUnit: 150000 }],
      });
      await confirmSalesOrder(pool, 'SALES', decEarly.orderId);
      await stampOrder(pool, decEarly.orderId, new Date('2026-12-01T00:00:00.000+07:00'), new Date('2026-12-01T00:00:00.000+07:00'));
    }

    // --- Operational Queues (stamped on 2026-12-02 + todayVn) ---
    const dec2Ts = new Date('2026-12-02T12:00:00+07:00');
    const todayVn = toVnDateString(new Date());
    const todayStartMs = new Date(`${todayVn}T00:00:01+07:00`).getTime();
    const todayTs = new Date(Math.max(todayStartMs, Date.now() - 5000));

    // 1) One SO with 2 short lines (TST-BLK1 & TST-BLK2) -> blockedOrderCount MUST be 1
    {
      const multiBlocked = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [
          { productUnitId: skus.get('TST-BLK1').unitId, inputQty: 4 },
          { productUnitId: skus.get('TST-BLK2').unitId, inputQty: 4 },
        ],
      });
      await confirmSalesOrder(pool, 'SALES', multiBlocked.orderId);
      await stampOrder(pool, multiBlocked.orderId, dec2Ts, dec2Ts);

      const d1 = await createDamageRecord(pool, 'WAREHOUSE', {
        productId: skus.get('TST-BLK1').id,
        qtyBase: 3,
        reason: 'Hỏng TST-BLK1 chặn dòng 1',
      });
      await pool.query('UPDATE damage_records SET created_at = $2 WHERE id = $1', [d1.damageId, dec2Ts]);
      await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'DAMAGE_RECORD' AND ref_id = $1", [d1.damageId, dec2Ts]);

      const d2 = await createDamageRecord(pool, 'WAREHOUSE', {
        productId: skus.get('TST-BLK2').id,
        qtyBase: 3,
        reason: 'Hỏng TST-BLK2 chặn dòng 2',
      });
      await pool.query('UPDATE damage_records SET created_at = $2 WHERE id = $1', [d2.damageId, dec2Ts]);
      await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'DAMAGE_RECORD' AND ref_id = $1", [d2.damageId, dec2Ts]);
    }

    // 2) One Draft SO with 2 lines of the same SKU TST-SAME (3+3=6 > V=5) -> Nháp thiếu hàng!
    {
      const sameShort = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [
          { productUnitId: skus.get('TST-SAME').unitId, inputQty: 3 },
          { productUnitId: skus.get('TST-SAME').unitId, inputQty: 3 },
        ],
      });
      await stampOrder(pool, sameShort.orderId, dec2Ts, null);
    }

    // 3) 31 Ready Drafts on TST-READY (stamped on 2026-12-02)
    for (let i = 1; i <= 31; i++) {
      const dr = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-READY').unitId, inputQty: 1 }],
      });
      await stampOrder(pool, dr.orderId, new Date(dec2Ts.getTime() + i * 1000), null);
    }

    // 4) Unsettled damaged sales return (for Manager D queue)
    {
      const retOrd = await createDraftOrder(pool, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: customer.default_ship_to,
        billToAddress: customer.default_bill_to,
        items: [{ productUnitId: skus.get('TST-RET').unitId, inputQty: 2 }],
      });
      await confirmSalesOrder(pool, 'SALES', retOrd.orderId);
      await stampOrder(pool, retOrd.orderId, dec2Ts, dec2Ts);
      await startPackingOrder(pool, 'WAREHOUSE', retOrd.orderId);
      const shp = await dispatchSalesOrder(pool, 'WAREHOUSE', retOrd.orderId, { carrierMethod: 'Xe tải' });
      const shpId = await stampShipment(pool, shp.shipmentCode, dec2Ts);
      const { rows: [sl] } = await pool.query('SELECT id FROM shipment_items WHERE shipment_id = $1', [shpId]);
      const retPend = await createSalesReturn(pool, 'WAREHOUSE', shpId, {
        items: [{ shipmentItemId: sl.id, sellableBaseQty: 0, damagedBaseQty: 1, reason: 'Hoàn hỏng chờ duyệt' }],
      });
      await pool.query('UPDATE sales_returns SET created_at = $2 WHERE id = $1', [retPend.returnId, dec2Ts]);
      await pool.query("UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SALES_RETURN' AND ref_id = $1", [retPend.returnId, dec2Ts]);
    }

    // 5) 1 Pending-Approval PO + 1 Open Receiving PO
    {
      const pendPo = await createPurchaseOrder(pool, 'WAREHOUSE', {
        supplierId: supplier.id,
        reason: 'PO chờ duyệt test',
        items: [{ productUnitId: skus.get('TST-BLK1').unitId, inputQty: 5 }],
      });
      await submitPurchaseOrder(pool, 'WAREHOUSE', pendPo.poId);
      await pool.query('UPDATE purchase_orders SET created_at = $2 WHERE id = $1', [pendPo.poId, dec2Ts]);

      const recvPo = await createPurchaseOrder(pool, 'WAREHOUSE', {
        supplierId: supplier.id,
        reason: 'PO chờ nhận test',
        items: [{ productUnitId: skus.get('TST-READY').unitId, inputQty: 10 }],
      });
      await submitPurchaseOrder(pool, 'WAREHOUSE', recvPo.poId);
      await approvePurchaseOrder(pool, 'MANAGER', recvPo.poId);
      await sendPurchaseOrder(pool, 'WAREHOUSE', recvPo.poId);
      await pool.query('UPDATE purchase_orders SET created_at = $2, approved_at = $2, sent_at = $2 WHERE id = $1', [recvPo.poId, dec2Ts]);
    }

    // 6) Exactly 3 orders created on todayVn (2 WHOLESALE confirmed, 1 ECOMMERCE packing)
    {
      for (const item of [
        { ch: 'WHOLESALE', ext: null, pack: false },
        { ch: 'WHOLESALE', ext: null, pack: false },
        { ch: 'ECOMMERCE', ext: 'TODAY-EC-1', pack: true },
      ]) {
        const o = await createDraftOrder(pool, 'SALES', {
          channel: item.ch,
          externalOrderRef: item.ext,
          customerId: customer.id,
          shipToAddress: customer.default_ship_to,
          billToAddress: customer.default_bill_to,
          items: [{ productUnitId: skus.get('TST-READY').unitId, inputQty: 1 }],
        });
        await confirmSalesOrder(pool, 'SALES', o.orderId);
        await stampOrder(pool, o.orderId, todayTs, todayTs);
        if (item.pack) {
          await startPackingOrder(pool, 'WAREHOUSE', o.orderId);
        }
      }
    }

    await pool.query('INSERT INTO demo_seed_versions (version) VALUES ($1)', [version]);
    console.log(`Áp dụng ${version}: hoàn tất dữ liệu kiểm thử báo cáo.`);
  }
} finally {
  await pool.end();
}
