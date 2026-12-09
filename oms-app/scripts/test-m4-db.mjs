import assert from 'node:assert/strict';
import pg from 'pg';
import { needsReorder } from '../lib/format.ts';
import {
  OmsBusinessError,
  completeSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
} from '../lib/sales-dispatch.ts';

if (!process.env.DATABASE_URL) {
  throw new Error('Thiếu DATABASE_URL cho test M4.');
}

const poolA = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 });
const poolB = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 });

async function getUnitBySku(sku) {
  const { rows: [unit] } = await poolA.query(
    `SELECT pu.id, pu.product_id, pu.catalogue_price
     FROM product_units pu
     JOIN products p ON p.id = pu.product_id
     WHERE p.sku = $1 AND pu.base_qty_per_unit = 1
     LIMIT 1`,
    [sku],
  );
  assert.ok(unit, `Thiếu quy cách cho SKU ${sku}`);
  return unit;
}

async function getBalance(sku) {
  const { rows: [bal] } = await poolA.query(
    `SELECT b.on_hand_qty AS h, b.reserved_qty AS r, b.quarantine_qty AS q, b.returned_damaged_qty AS d,
       (b.on_hand_qty - b.quarantine_qty - b.reserved_qty) AS available, p.reorder_point
     FROM inventory_balances b
     JOIN products p ON p.id = b.product_id
     WHERE p.sku = $1`,
    [sku],
  );
  return bal;
}

async function getCustomerId() {
  const { rows: [c] } = await poolA.query('SELECT id FROM customers ORDER BY name LIMIT 1');
  assert.ok(c, 'Thiếu khách hàng mẫu');
  return c.id;
}

try {
  const customerId = await getCustomerId();

  // 1. X1: Hai kết nối DB thực sự cùng xác nhận hai đơn 7 trên X-RACE (H=10)
  {
    const unit = await getUnitBySku('X-RACE');
    const before = await getBalance('X-RACE');
    assert.deepEqual(before, { h: 10, r: 0, q: 0, d: 0, available: 10, reorder_point: 3 });

    const draftWholesale = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId,
      shipToAddress: 'Kho X1 - Sỉ',
      billToAddress: 'Hóa đơn X1 - Sỉ',
      items: [{ productUnitId: unit.id, inputQty: 7, pricePerInputUnit: 10000 }],
    });
    const draftEcom = await createDraftOrder(poolB, 'SALES', {
      channel: 'ECOMMERCE',
      externalOrderRef: 'X1-SAN-01',
      customerId,
      shipToAddress: 'Kho X1 - Sàn',
      billToAddress: 'Hóa đơn X1 - Sàn',
      items: [{ productUnitId: unit.id, inputQty: 7, pricePerInputUnit: 10000 }],
    });

    const [resA, resB] = await Promise.all([
      confirmSalesOrder(poolA, 'SALES', draftWholesale.orderId),
      confirmSalesOrder(poolB, 'SALES', draftEcom.orderId),
    ]);

    const successes = [resA, resB].filter(r => r.ok);
    const failures = [resA, resB].filter(r => !r.ok);
    assert.equal(successes.length, 1, 'X1: chỉ đúng 1 đơn được xác nhận');
    assert.equal(failures.length, 1, 'X1: đơn còn lại phải bị từ chối');
    assert.equal(failures[0].status, 'DRAFT');
    assert.equal(failures[0].shortages[0].shortage, 4, 'X1: đơn thua phải báo thiếu đúng 4');

    const after = await getBalance('X-RACE');
    assert.deepEqual(after, { h: 10, r: 7, q: 0, d: 0, available: 3, reorder_point: 3 });

    const { rows: invRows } = await poolA.query(
      'SELECT invoice_code, status, total_amount FROM invoices WHERE sales_order_id = ANY($1::uuid[])',
      [[draftWholesale.orderId, draftEcom.orderId]],
    );
    assert.equal(invRows.length, 1, 'X1: chỉ được có đúng 1 invoice');
    assert.equal(invRows[0].status, 'ISSUED');
    assert.equal(Number(invRows[0].total_amount), 70000);

    const { rows: movRows } = await poolA.query(
      "SELECT qty_delta, balance_bucket, movement_type FROM stock_movements WHERE product_id = $1 AND movement_type = 'RESERVE'",
      [unit.product_id],
    );
    assert.equal(movRows.length, 1);
    assert.equal(movRows[0].qty_delta, 7);
    console.log(`PASS X1: thắng=${successes[0].orderCode} (${successes[0].invoiceCode}), thua=${failures[0].orderCode} thiếu 4, R=7, V=3.`);
  }

  // 2. X2: Gửi bàn giao đồng thời / lặp cho cùng đơn 3 khi H=9 + kiểm tra vai trò sai
  {
    const unit = await getUnitBySku('X-LAP');
    const before = await getBalance('X-LAP');
    assert.deepEqual(before, { h: 9, r: 0, q: 0, d: 0, available: 9, reorder_point: 3 });

    const order = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId,
      shipToAddress: 'Địa chỉ X2',
      billToAddress: 'Hóa đơn X2',
      items: [{ productUnitId: unit.id, inputQty: 3, pricePerInputUnit: 10000 }],
    });

    // Kiểm tra sai vai trò trên confirm / pack / dispatch / complete
    await assert.rejects(
      () => confirmSalesOrder(poolA, 'WAREHOUSE', order.orderId),
      err => err instanceof OmsBusinessError && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => confirmSalesOrder(poolA, 'MANAGER', order.orderId),
      err => err instanceof OmsBusinessError && err.code === 'FORBIDDEN_ROLE',
    );

    const confirmed = await confirmSalesOrder(poolA, 'SALES', order.orderId);
    assert.equal(confirmed.ok, true);

    await assert.rejects(
      () => startPackingOrder(poolA, 'SALES', order.orderId),
      err => err instanceof OmsBusinessError && err.code === 'FORBIDDEN_ROLE',
    );
    await startPackingOrder(poolA, 'WAREHOUSE', order.orderId);

    await assert.rejects(
      () => dispatchSalesOrder(poolA, 'SALES', order.orderId, { carrierMethod: 'Xe tải' }),
      err => err instanceof OmsBusinessError && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => dispatchSalesOrder(poolA, 'MANAGER', order.orderId, { carrierMethod: 'Xe tải' }),
      err => err instanceof OmsBusinessError && err.code === 'FORBIDDEN_ROLE',
    );

    // Gửi bàn giao đồng thời từ 2 kết nối + 1 lần lặp tuần tự
    const [d1, d2] = await Promise.all([
      dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, { carrierMethod: 'Xe tải X2', trackingCode: 'X2-001' }),
      dispatchSalesOrder(poolB, 'WAREHOUSE', order.orderId, { carrierMethod: 'Xe tải X2', trackingCode: 'X2-001' }),
    ]);
    const d3 = await dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, { carrierMethod: 'Xe tải X2' });

    assert.equal(d1.shipmentCode, d2.shipmentCode);
    assert.equal(d1.shipmentCode, d3.shipmentCode);
    assert.equal([d1.alreadyDispatched, d2.alreadyDispatched].filter(x => !x).length, 1);
    assert.equal(d3.alreadyDispatched, true);

    const { rows: shpRows } = await poolA.query('SELECT shipment_code FROM shipments WHERE sales_order_id = $1', [order.orderId]);
    assert.equal(shpRows.length, 1, 'X2: chỉ được có đúng 1 phiếu xuất');

    const { rows: shipOutMovs } = await poolA.query(
      "SELECT balance_bucket, qty_delta FROM stock_movements WHERE product_id = $1 AND movement_type = 'SHIP_OUT' ORDER BY balance_bucket",
      [unit.product_id],
    );
    assert.deepEqual(shipOutMovs, [
      { balance_bucket: 'ON_HAND', qty_delta: -3 },
      { balance_bucket: 'RESERVED', qty_delta: -3 },
    ]);

    const after = await getBalance('X-LAP');
    assert.deepEqual(after, { h: 6, r: 0, q: 0, d: 0, available: 6, reorder_point: 3 });

    await assert.rejects(
      () => completeSalesOrder(poolA, 'SALES', order.orderId),
      err => err instanceof OmsBusinessError && err.code === 'FORBIDDEN_ROLE',
    );
    await completeSalesOrder(poolA, 'WAREHOUSE', order.orderId);
    const afterComplete = await getBalance('X-LAP');
    assert.deepEqual(afterComplete, after, 'Completed không được đổi tồn kho');
    console.log(`PASS X2: đơn=${order.orderCode}, phiếu xuất duy nhất=${d1.shipmentCode}, H=6, R=0, V=6.`);
  }

  // 3. Đơn nhiều SKU thiếu một dòng -> từ chối toàn đơn (không giữ dòng đủ)
  {
    const unitA = await getUnitBySku('M4-MULTI-A');
    const unitB = await getUnitBySku('M4-MULTI-B');
    const multiDraft = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId,
      shipToAddress: 'Kho đa dòng',
      billToAddress: 'Hóa đơn đa dòng',
      items: [
        { productUnitId: unitA.id, inputQty: 3, pricePerInputUnit: 10000 }, // đủ (cần 3 <= 5)
        { productUnitId: unitB.id, inputQty: 2, pricePerInputUnit: 15000 }, // thiếu (cần 2 > 1)
      ],
    });
    const res = await confirmSalesOrder(poolA, 'SALES', multiDraft.orderId);
    assert.equal(res.ok, false);
    assert.equal(res.status, 'DRAFT');
    assert.equal(res.shortages.length, 1);
    assert.equal(res.shortages[0].sku, 'M4-MULTI-B');
    assert.equal(res.shortages[0].shortage, 1);

    const balA = await getBalance('M4-MULTI-A');
    const balB = await getBalance('M4-MULTI-B');
    assert.equal(balA.r, 0, 'Không được giữ dòng A khi dòng B thiếu');
    assert.equal(balB.r, 0);
    const { rowCount: invCount } = await poolA.query('SELECT 1 FROM invoices WHERE sales_order_id = $1', [multiDraft.orderId]);
    assert.equal(invCount, 0);
    console.log(`PASS Multi-SKU rejection: đơn=${multiDraft.orderCode} giữ DRAFT, M4-MULTI-A R=0, M4-MULTI-B R=0.`);
  }

  // 4. Kiểm biên ngưỡng nhập: H - Q == reorder_point -> không cảnh báo
  {
    const unit = await getUnitBySku('M4-THRESH');
    const order = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId,
      shipToAddress: 'Biên ngưỡng',
      billToAddress: 'Biên ngưỡng',
      items: [{ productUnitId: unit.id, inputQty: 3, pricePerInputUnit: 10000 }],
    });
    await confirmSalesOrder(poolA, 'SALES', order.orderId);
    await startPackingOrder(poolA, 'WAREHOUSE', order.orderId);
    const dispatched = await dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, { carrierMethod: 'Xe tải' });
    const bal = await getBalance('M4-THRESH');
    assert.deepEqual(bal, { h: 7, r: 0, q: 0, d: 0, available: 7, reorder_point: 7 });
    assert.equal(needsReorder(bal.h, bal.q, bal.reorder_point), false, 'H - Q bằng ngưỡng không được cảnh báo');
    assert.equal(dispatched.reorderAlerts.length, 0);
    console.log(`PASS Threshold boundary: H=7, Q=0, ngưỡng=7 -> không cảnh báo.`);
  }

  // 5. Đối chiếu chênh lệch sổ kho bằng 0 trên tất cả SKU
  {
    const { rows: mismatches } = await poolA.query(
      `SELECT p.sku, b.on_hand_qty, b.reserved_qty, b.quarantine_qty, b.returned_damaged_qty,
         COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND'), 0)::int AS jh,
         COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RESERVED'), 0)::int AS jr,
         COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'QUARANTINE'), 0)::int AS jq,
         COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RETURNED_DAMAGED'), 0)::int AS jd
       FROM products p
       JOIN inventory_balances b ON b.product_id = p.id
       LEFT JOIN stock_movements m ON m.product_id = p.id
       GROUP BY p.id, p.sku, b.on_hand_qty, b.reserved_qty, b.quarantine_qty, b.returned_damaged_qty
       HAVING b.on_hand_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND'), 0)
           OR b.reserved_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RESERVED'), 0)
           OR b.quarantine_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'QUARANTINE'), 0)
           OR b.returned_damaged_qty <> COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RETURNED_DAMAGED'), 0)`,
    );
    assert.equal(mismatches.length, 0, 'Mọi SKU phải có chênh lệch 4 bucket = 0');
    console.log('PASS Journal reconciliation: 0 chênh lệch trên tất cả SKU.');
  }
} finally {
  await poolA.end();
  await poolB.end();
}
