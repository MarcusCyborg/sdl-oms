import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { connectTestDb, testDbTarget, verifyTestDb } from './test-db-target.mjs';
import { assertJournalMatches } from './test-ledger.mjs';
import { OmsBusinessError } from '../lib/oms-common.ts';
import {
  approvePurchaseOrder,
  closePurchaseOrderEarly,
  createPurchaseOrder,
  receiveGoodsReceipt,
  returnPurchaseOrderForRevision,
  sendPurchaseOrder,
  submitPurchaseOrder,
  updatePurchaseOrderDraft,
} from '../lib/purchasing.ts';
import {
  cancelSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
} from '../lib/sales-dispatch.ts';

const target = testDbTarget();
const poolOptions = {
  connectionString: target.connectionString,
  max: 1,
  connectionTimeoutMillis: 5000,
  onConnect: client => verifyTestDb(client, target),
};
const poolA = new pg.Pool({ ...poolOptions, application_name: 'm5_sql_a' });
const poolB = new pg.Pool({ ...poolOptions, application_name: 'm5_sql_b' });

async function writtenState() {
  const tables = [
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
  ];
  const { rows: [state] } = await poolA.query(
    'SELECT ' +
      tables
        .map(table => `(SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) FROM ${table} t) AS ${table}`)
        .join(','),
  );
  return state;
}

async function rejectedWithoutChange(operation, code) {
  const before = await writtenState();
  await assert.rejects(operation, err => err?.code === code);
  assert.deepEqual(await writtenState(), before);
}

async function getSkuUnits(sku) {
  const { rows } = await poolA.query(
    `SELECT pu.id, pu.product_id, pu.unit_name, pu.base_qty_per_unit, pu.catalogue_price
     FROM product_units pu
     JOIN products p ON p.id = pu.product_id
     WHERE p.sku = $1
     ORDER BY pu.base_qty_per_unit ASC`,
    [sku],
  );
  assert.ok(rows.length > 0, `Thiếu quy cách cho SKU ${sku}`);
  return rows;
}

async function getBalanceAndIncoming(sku) {
  const { rows: [row] } = await poolA.query(
    `SELECT b.on_hand_qty AS h, b.reserved_qty AS r, b.quarantine_qty AS q, b.returned_damaged_qty AS d,
       (b.on_hand_qty - b.quarantine_qty - b.reserved_qty) AS available,
       COALESCE((
         SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::int
         FROM purchase_order_items item
         JOIN product_units pu ON pu.id = item.product_unit_id
         JOIN purchase_orders po ON po.id = item.purchase_order_id
         LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
         WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
       ), 0)::int AS incoming
     FROM products p
     JOIN inventory_balances b ON b.product_id = p.id
     WHERE p.sku = $1`,
    [sku],
  );
  return row;
}

async function raceCancelVsDispatch(orderId) {
  const gate = await connectTestDb();
  let watcher;
  let attempts = [];
  try {
    watcher = await connectTestDb();
    await gate.query('BEGIN');
    const { rowCount } = await gate.query('SELECT id FROM sales_orders WHERE id = $1 FOR UPDATE', [orderId]);
    assert.equal(rowCount, 1);
    const [{ rows: [a] }, { rows: [b] }] = await Promise.all([
      poolA.query('SELECT pg_backend_pid() AS pid'),
      poolB.query('SELECT pg_backend_pid() AS pid'),
    ]);
    attempts = [
      cancelSalesOrder(poolA, 'SALES', orderId),
      dispatchSalesOrder(poolB, 'WAREHOUSE', orderId, { carrierMethod: 'Xe tải tranh khóa M5' }),
    ];
    const settled = Promise.allSettled(attempts);
    const deadline = Date.now() + 5000;
    let blocked;
    do {
      ({ rows: blocked } = await watcher.query(
        `SELECT pid, wait_event, pg_blocking_pids(pid) AS blockers
         FROM pg_stat_activity
         WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'
           AND query LIKE '%FROM sales_orders%' AND query LIKE '%FOR UPDATE%'
           AND cardinality(pg_blocking_pids(pid)) > 0
         ORDER BY pid`,
        [[a.pid, b.pid]],
      ));
      if (blocked.length === 2) break;
      await delay(25);
    } while (Date.now() < deadline);
    assert.equal(blocked.length, 2, 'Cần thấy cả cancel và dispatch cùng chờ khóa sales_orders');
    assert.ok(blocked.some(row => row.blockers.includes(gate.processID)));
    await gate.query('ROLLBACK');
    return await settled;
  } finally {
    await gate.end().catch(() => {});
    await Promise.allSettled(attempts);
    await watcher?.end();
  }
}

try {
  const { rows: [customer] } = await poolA.query('SELECT id FROM customers ORDER BY name LIMIT 1');
  const { rows: [supplier] } = await poolA.query('SELECT id FROM suppliers ORDER BY name LIMIT 1');
  assert.ok(customer && supplier);

  // 1. C1: Hủy Packing (H=6, đơn 3), gửi hủy lại không nhả lần hai, hủy Draft 1 chai, không cho hủy sau xuất
  {
    const [unitCa] = await getSkuUnits('C-A');
    assert.deepEqual(await getBalanceAndIncoming('C-A'), { h: 6, r: 0, q: 0, d: 0, available: 6, incoming: 0 });

    const order3 = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId: customer.id,
      shipToAddress: 'Địa chỉ C1',
      billToAddress: 'Hóa đơn C1',
      items: [{ productUnitId: unitCa.id, inputQty: 3, pricePerInputUnit: 10000 }],
    });
    const confirmed = await confirmSalesOrder(poolA, 'SALES', order3.orderId);
    assert.equal(confirmed.ok, true);
    await startPackingOrder(poolA, 'WAREHOUSE', order3.orderId);
    assert.deepEqual(await getBalanceAndIncoming('C-A'), { h: 6, r: 3, q: 0, d: 0, available: 3, incoming: 0 });

    // Sai vai trò không được hủy
    await rejectedWithoutChange(() => cancelSalesOrder(poolA, 'WAREHOUSE', order3.orderId), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => cancelSalesOrder(poolA, 'MANAGER', order3.orderId), 'FORBIDDEN_ROLE');

    // Sales hủy khi Packing
    const cancelled = await cancelSalesOrder(poolA, 'SALES', order3.orderId);
    assert.equal(cancelled.alreadyCancelled, false);
    assert.equal(cancelled.invoiceCode, confirmed.invoiceCode);
    assert.equal(cancelled.invoiceStatus, 'VOID');
    assert.deepEqual(await getBalanceAndIncoming('C-A'), { h: 6, r: 0, q: 0, d: 0, available: 6, incoming: 0 });

    // Invoice giữ nguyên mã và chuyển VOID, có movement +3 và -3 cùng dòng bán, không shipment
    const { rows: [invRow] } = await poolA.query(
      'SELECT invoice_code, status, voided_at FROM invoices WHERE sales_order_id = $1',
      [order3.orderId],
    );
    assert.equal(invRow.invoice_code, confirmed.invoiceCode);
    assert.equal(invRow.status, 'VOID');
    assert.ok(invRow.voided_at);

    const { rows: movRows } = await poolA.query(
      `SELECT movement_type, balance_bucket, qty_delta, sales_order_item_id
       FROM stock_movements WHERE ref_type = 'SALES_ORDER' AND ref_id = $1 ORDER BY created_at ASC, id ASC`,
      [order3.orderId],
    );
    assert.equal(movRows.length, 2);
    assert.equal(movRows[0].movement_type, 'RESERVE');
    assert.equal(movRows[0].qty_delta, 3);
    assert.equal(movRows[1].movement_type, 'RELEASE');
    assert.equal(movRows[1].balance_bucket, 'RESERVED');
    assert.equal(movRows[1].qty_delta, -3);
    assert.equal(movRows[0].sales_order_item_id, movRows[1].sales_order_item_id);
    assert.equal((await poolA.query('SELECT 1 FROM shipments WHERE sales_order_id = $1', [order3.orderId])).rowCount, 0);

    // Gửi hủy lại không nhả lần hai & không đổi DB
    const beforeReCancel = await writtenState();
    const reCancelled = await cancelSalesOrder(poolA, 'SALES', order3.orderId);
    assert.equal(reCancelled.alreadyCancelled, true);
    assert.deepEqual(await writtenState(), beforeReCancel);

    // Không được bàn giao đơn đã hủy
    await rejectedWithoutChange(
      () => dispatchSalesOrder(poolA, 'WAREHOUSE', order3.orderId, { carrierMethod: 'Xe tải' }),
      'INVALID_STATUS',
    );

    // Hủy riêng một Draft 1 chai: không invoice, không movement
    const draft1 = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId: customer.id,
      shipToAddress: 'C1 Draft',
      billToAddress: 'C1 Draft',
      items: [{ productUnitId: unitCa.id, inputQty: 1 }],
    });
    const draftCancel = await cancelSalesOrder(poolA, 'SALES', draft1.orderId);
    assert.equal(draftCancel.previousStatus, 'DRAFT');
    assert.equal(draftCancel.invoiceCode, null);
    assert.equal((await poolA.query('SELECT 1 FROM invoices WHERE sales_order_id = $1', [draft1.orderId])).rowCount, 0);
    assert.equal((await poolA.query("SELECT 1 FROM stock_movements WHERE ref_type = 'SALES_ORDER' AND ref_id = $1", [draft1.orderId])).rowCount, 0);
    console.log(`PASS C1 SQL: hủy Packing (${order3.orderCode}, invoice ${confirmed.invoiceCode} -> VOID) + hủy Draft 1 (${draft1.orderCode}).`);
  }

  // 2. Tranh khóa đồng thời giữa Hủy (Sales) và Bàn giao (Kho) trên C-RACE + từ chối hủy sau xuất
  {
    const [unitRace] = await getSkuUnits('C-RACE');
    const raceOrder = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE',
      customerId: customer.id,
      shipToAddress: 'Địa chỉ race',
      billToAddress: 'Hóa đơn race',
      items: [{ productUnitId: unitRace.id, inputQty: 3 }],
    });
    await confirmSalesOrder(poolA, 'SALES', raceOrder.orderId);
    await startPackingOrder(poolA, 'WAREHOUSE', raceOrder.orderId);

    const [cancelOutcome, dispatchOutcome] = await raceCancelVsDispatch(raceOrder.orderId);
    const fulfilledCount = [cancelOutcome, dispatchOutcome].filter(r => r.status === 'fulfilled').length;
    const rejectedCount = [cancelOutcome, dispatchOutcome].filter(r => r.status === 'rejected').length;
    assert.equal(fulfilledCount, 1, 'Chỉ một lệnh hủy hoặc bàn giao được thành công');
    assert.equal(rejectedCount, 1, 'Lệnh còn lại phải bị từ chối');
    const rejectedReason = [cancelOutcome, dispatchOutcome].find(r => r.status === 'rejected').reason;
    assert.ok(rejectedReason instanceof OmsBusinessError && rejectedReason.code === 'INVALID_STATUS');

    // Nếu cancel thắng trên raceOrder, tạo thêm một đơn đã xuất thực sự để chắc chắn đơn đã xuất không thể hủy
    const raceBal = await getBalanceAndIncoming('C-RACE');
    if (cancelOutcome.status === 'fulfilled') {
      assert.deepEqual(raceBal, { h: 5, r: 0, q: 0, d: 0, available: 5, incoming: 0 });
      const shippedOrder = await createDraftOrder(poolA, 'SALES', {
        channel: 'WHOLESALE',
        customerId: customer.id,
        shipToAddress: 'Địa chỉ đã xuất',
        billToAddress: 'Hóa đơn đã xuất',
        items: [{ productUnitId: unitRace.id, inputQty: 2 }],
      });
      await confirmSalesOrder(poolA, 'SALES', shippedOrder.orderId);
      await startPackingOrder(poolA, 'WAREHOUSE', shippedOrder.orderId);
      await dispatchSalesOrder(poolA, 'WAREHOUSE', shippedOrder.orderId, { carrierMethod: 'Xe tải' });
      await rejectedWithoutChange(() => cancelSalesOrder(poolA, 'SALES', shippedOrder.orderId), 'INVALID_STATUS');
    } else {
      assert.deepEqual(raceBal, { h: 2, r: 0, q: 0, d: 0, available: 2, incoming: 0 });
      await rejectedWithoutChange(() => cancelSalesOrder(poolA, 'SALES', raceOrder.orderId), 'INVALID_STATUS');
    }
    console.log('PASS Cancel vs Dispatch lock race & post-dispatch cancel rejection.');
  }

  // 3. P1 -> P2 -> P3 + Kiểm tra nhận nhầm dòng PO, sai SKU đơn vị, quá lượng, sai vai trò/trạng thái, idempotency và rollback
  {
    const unitsA = await getSkuUnits('P-A');
    const unitAChai = unitsA.find(u => u.base_qty_per_unit === 1);
    const unitAThung = unitsA.find(u => u.base_qty_per_unit === 10);
    const [unitB] = await getSkuUnits('P-B');
    const [unitOther] = await getSkuUnits('P-OTHER');
    assert.ok(unitAChai && unitAThung && unitB && unitOther);

    // Tạo PO2 phụ cho P-OTHER để test nhận nhầm dòng PO
    const po2 = await createPurchaseOrder(poolA, 'WAREHOUSE', {
      supplierId: supplier.id,
      reason: 'PO phụ kiểm tra nhận nhầm dòng',
      items: [{ productUnitId: unitOther.id, inputQty: 5 }],
    });
    await submitPurchaseOrder(poolA, 'WAREHOUSE', po2.poId);
    await approvePurchaseOrder(poolA, 'MANAGER', po2.poId);
    await sendPurchaseOrder(poolA, 'WAREHOUSE', po2.poId);
    const { rows: [po2Line] } = await poolA.query(
      'SELECT id FROM purchase_order_items WHERE purchase_order_id = $1',
      [po2.poId],
    );

    // Tạo PO1 cho P1: A = 2 thùng x 10 chai, B = 9 gói
    await rejectedWithoutChange(
      () => createPurchaseOrder(poolA, 'SALES', { supplierId: supplier.id, items: [{ productUnitId: unitB.id, inputQty: 1 }] }),
      'FORBIDDEN_ROLE',
    );
    const po1 = await createPurchaseOrder(poolA, 'WAREHOUSE', {
      supplierId: supplier.id,
      reason: 'P1 test',
      items: [
        { productUnitId: unitAThung.id, inputQty: 1 }, // cố tình đặt 1 trước rồi sửa lại sau trả sửa
        { productUnitId: unitB.id, inputQty: 9 },
      ],
    });
    assert.deepEqual(await getBalanceAndIncoming('P-A'), { h: 0, r: 0, q: 0, d: 0, available: 0, incoming: 0 });

    // Không cho gửi/nhận/đóng khi còn Draft
    await rejectedWithoutChange(() => sendPurchaseOrder(poolA, 'WAREHOUSE', po1.poId), 'INVALID_STATUS');
    await rejectedWithoutChange(() => closePurchaseOrderEarly(poolA, 'WAREHOUSE', po1.poId), 'INVALID_STATUS');
    await rejectedWithoutChange(() => approvePurchaseOrder(poolA, 'MANAGER', po1.poId), 'INVALID_STATUS');

    await submitPurchaseOrder(poolA, 'WAREHOUSE', po1.poId);
    await rejectedWithoutChange(() => sendPurchaseOrder(poolA, 'WAREHOUSE', po1.poId), 'INVALID_STATUS');
    await rejectedWithoutChange(() => approvePurchaseOrder(poolA, 'WAREHOUSE', po1.poId), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => returnPurchaseOrderForRevision(poolA, 'WAREHOUSE', po1.poId, 'Sai vai trò'), 'FORBIDDEN_ROLE');

    // Quản lý trả sửa về Draft -> Kho sửa A thành 2 thùng x 10 -> trình lại -> Quản lý duyệt
    await returnPurchaseOrderForRevision(poolA, 'MANAGER', po1.poId, 'Tăng số lượng A lên 2 thùng');
    await updatePurchaseOrderDraft(poolA, 'WAREHOUSE', po1.poId, {
      supplierId: supplier.id,
      reason: 'P1 sau chỉnh sửa',
      items: [
        { productUnitId: unitAThung.id, inputQty: 2 },
        { productUnitId: unitB.id, inputQty: 9 },
      ],
    });
    await submitPurchaseOrder(poolA, 'WAREHOUSE', po1.poId);
    await approvePurchaseOrder(poolA, 'MANAGER', po1.poId, 'Đã duyệt P1');

    // Sau duyệt (sent_at rỗng): khóa sửa dòng, khóa trả sửa, incoming vẫn = 0
    const { rows: [po1AfterApprove] } = await poolA.query(
      'SELECT status, approved_by, sent_at FROM purchase_orders WHERE id = $1',
      [po1.poId],
    );
    assert.equal(po1AfterApprove.status, 'PENDING_APPROVAL');
    assert.ok(po1AfterApprove.approved_by);
    assert.equal(po1AfterApprove.sent_at, null);
    assert.deepEqual(await getBalanceAndIncoming('P-A'), { h: 0, r: 0, q: 0, d: 0, available: 0, incoming: 0 });
    assert.deepEqual(await getBalanceAndIncoming('P-B'), { h: 0, r: 0, q: 0, d: 0, available: 0, incoming: 0 });

    await rejectedWithoutChange(
      () => updatePurchaseOrderDraft(poolA, 'WAREHOUSE', po1.poId, {
        supplierId: supplier.id,
        items: [{ productUnitId: unitB.id, inputQty: 1 }],
      }),
      'INVALID_STATUS',
    );
    await rejectedWithoutChange(() => returnPurchaseOrderForRevision(poolA, 'MANAGER', po1.poId), 'INVALID_STATUS');

    // Kho xác nhận đã gửi NCC -> OPEN, incoming A=20, B=9, H=0
    await rejectedWithoutChange(() => sendPurchaseOrder(poolA, 'SALES', po1.poId), 'FORBIDDEN_ROLE');
    await sendPurchaseOrder(poolA, 'WAREHOUSE', po1.poId);
    assert.deepEqual(await getBalanceAndIncoming('P-A'), { h: 0, r: 0, q: 0, d: 0, available: 0, incoming: 20 });
    assert.deepEqual(await getBalanceAndIncoming('P-B'), { h: 0, r: 0, q: 0, d: 0, available: 0, incoming: 9 });

    const { rows: po1Lines } = await poolA.query(
      `SELECT poi.id, p.sku
       FROM purchase_order_items poi
       JOIN product_units pu ON pu.id = poi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE poi.purchase_order_id = $1`,
      [po1.poId],
    );
    const lineA = po1Lines.find(l => l.sku === 'P-A');
    const lineB = po1Lines.find(l => l.sku === 'P-B');
    assert.ok(lineA && lineB);

    // Kiểm tra âm trước khi nhận: sai vai trò, sai dòng PO, sai SKU đơn vị, số lượng <= 0, quá lượng (1 dòng & gộp 2 dòng), lỗi trigger rollback
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'SALES', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 1 }] }),
      'FORBIDDEN_ROLE',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'MANAGER', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 1 }] }),
      'FORBIDDEN_ROLE',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: po2Line.id, receivedUnitId: unitOther.id, inputQty: 1 }] }),
      'INVALID_PO_LINE',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitB.id, inputQty: 1 }] }),
      'SKU_MISMATCH',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitOther.id, inputQty: 1 }] }),
      'SKU_MISMATCH',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 0 }] }),
      'INVALID_INPUT',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitAThung.id, inputQty: 3 }] }),
      'OVER_RECEIPT',
    );
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, {
        items: [
          { poItemId: lineA.id, receivedUnitId: unitAThung.id, inputQty: 1 },
          { poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 11 },
        ],
      }),
      'OVER_RECEIPT',
    );

    // Rollback có kiểm soát khi update inventory_balances lỗi giữa transaction
    await poolA.query(`CREATE FUNCTION m5_test_fail_balance() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'M5 test injected receipt balance failure' USING ERRCODE = 'P0001'; END; $$`);
    await poolA.query(`CREATE TRIGGER m5_test_fail_balance BEFORE UPDATE ON inventory_balances
      FOR EACH ROW EXECUTE FUNCTION m5_test_fail_balance()`);
    try {
      await rejectedWithoutChange(
        () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, {
          idempotencyKey: 'm5-p2-rollback-probe',
          items: [{ poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 5 }],
        }),
        'P0001',
      );
    } finally {
      await poolA.query('DROP TRIGGER m5_test_fail_balance ON inventory_balances');
      await poolA.query('DROP FUNCTION m5_test_fail_balance()');
    }

    // P2 Đợt 1: A 1 thùng, B 3 gói (có idempotencyKey)
    const batch1 = await receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, {
      idempotencyKey: 'm5-p2-batch-1',
      note: 'Đợt 1',
      items: [
        { poItemId: lineA.id, receivedUnitId: unitAThung.id, inputQty: 1 },
        { poItemId: lineB.id, receivedUnitId: unitB.id, inputQty: 3 },
      ],
    });
    assert.equal(batch1.alreadyRecorded, false);
    assert.equal(batch1.poStatus, 'PARTIALLY_RECEIVED');
    assert.deepEqual(await getBalanceAndIncoming('P-A'), { h: 10, r: 0, q: 0, d: 0, available: 10, incoming: 10 });
    assert.deepEqual(await getBalanceAndIncoming('P-B'), { h: 3, r: 0, q: 0, d: 0, available: 3, incoming: 6 });

    // Gửi lại cùng idempotencyKey (kể cả đồng thời trên 2 pool) -> không tạo phiếu mới, không cộng H lần hai
    const stateBeforeDup = await writtenState();
    const [dupA, dupB] = await Promise.all([
      receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, {
        idempotencyKey: 'm5-p2-batch-1',
        items: [
          { poItemId: lineA.id, receivedUnitId: unitAThung.id, inputQty: 1 },
          { poItemId: lineB.id, receivedUnitId: unitB.id, inputQty: 3 },
        ],
      }),
      receiveGoodsReceipt(poolB, 'WAREHOUSE', po1.poId, {
        idempotencyKey: 'm5-p2-batch-1',
        items: [
          { poItemId: lineA.id, receivedUnitId: unitAThung.id, inputQty: 1 },
          { poItemId: lineB.id, receivedUnitId: unitB.id, inputQty: 3 },
        ],
      }),
    ]);
    assert.equal(dupA.alreadyRecorded, true);
    assert.equal(dupB.alreadyRecorded, true);
    assert.equal(dupA.receiptCode, batch1.receiptCode);
    assert.equal(dupB.receiptCode, batch1.receiptCode);
    assert.deepEqual(await writtenState(), stateBeforeDup);

    // P2 Đợt 2: A 2 chai lẻ, B 2 gói
    const batch2 = await receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, {
      idempotencyKey: 'm5-p2-batch-2',
      note: 'Đợt 2',
      items: [
        { poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 2 },
        { poItemId: lineB.id, receivedUnitId: unitB.id, inputQty: 2 },
      ],
    });
    assert.equal(batch2.alreadyRecorded, false);
    assert.notEqual(batch2.receiptCode, batch1.receiptCode);
    assert.equal(batch2.poStatus, 'PARTIALLY_RECEIVED');
    assert.deepEqual(await getBalanceAndIncoming('P-A'), { h: 12, r: 0, q: 0, d: 0, available: 12, incoming: 8 });
    assert.deepEqual(await getBalanceAndIncoming('P-B'), { h: 5, r: 0, q: 0, d: 0, available: 5, incoming: 4 });

    // Không cho nhận vượt phần còn lại sau đợt 2 (P-A còn 8, thử nhận 9 chai)
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 9 }] }),
      'OVER_RECEIPT',
    );

    // P3: Đóng sớm PO1
    await rejectedWithoutChange(() => closePurchaseOrderEarly(poolA, 'SALES', po1.poId), 'FORBIDDEN_ROLE');
    const closedEarly = await closePurchaseOrderEarly(poolA, 'WAREHOUSE', po1.poId);
    assert.equal(closedEarly.alreadyClosed, false);

    assert.deepEqual(await getBalanceAndIncoming('P-A'), { h: 12, r: 0, q: 0, d: 0, available: 12, incoming: 0 });
    assert.deepEqual(await getBalanceAndIncoming('P-B'), { h: 5, r: 0, q: 0, d: 0, available: 5, incoming: 0 });

    const { rows: [po1Closed] } = await poolA.query(
      'SELECT status, closed_at FROM purchase_orders WHERE id = $1',
      [po1.poId],
    );
    assert.equal(po1Closed.status, 'CLOSED');
    assert.ok(po1Closed.closed_at);

    // Không tạo phiếu thứ ba; vẫn giữ 2 phiếu và số chưa giao 8 / 4
    const { rows: po1Receipts } = await poolA.query(
      'SELECT receipt_code FROM goods_receipts WHERE purchase_order_id = $1 ORDER BY received_at',
      [po1.poId],
    );
    assert.equal(po1Receipts.length, 2);

    const { rows: undeliveredRows } = await poolA.query(
      `SELECT p.sku, poi.ordered_base_qty - COALESCE(SUM(gri.received_base_qty), 0)::int AS undelivered
       FROM purchase_order_items poi
       JOIN product_units pu ON pu.id = poi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       LEFT JOIN goods_receipt_items gri ON gri.po_item_id = poi.id
       WHERE poi.purchase_order_id = $1
       GROUP BY p.sku, poi.ordered_base_qty
       ORDER BY p.sku`,
      [po1.poId],
    );
    assert.deepEqual(undeliveredRows, [
      { sku: 'P-A', undelivered: 8 },
      { sku: 'P-B', undelivered: 4 },
    ]);

    // Thử nhận thêm sau khi đóng sớm phải bị từ chối
    await rejectedWithoutChange(
      () => receiveGoodsReceipt(poolA, 'WAREHOUSE', po1.poId, { items: [{ poItemId: lineA.id, receivedUnitId: unitAChai.id, inputQty: 1 }] }),
      'INVALID_STATUS',
    );
    console.log(`PASS P1-P3 SQL: ${po1.poCode}, 2 phiếu (${batch1.receiptCode}, ${batch2.receiptCode}), đóng sớm incoming=0, H=12/5.`);
  }

  // 4. Đối chiếu chênh lệch từng bucket H/R/Q/D = 0 trên toàn bộ SKU
  await assertJournalMatches(poolA);
} finally {
  await poolA.end();
  await poolB.end();
}
