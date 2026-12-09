import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { connectTestDb, testDbTarget, verifyTestDb } from './test-db-target.mjs';
import { assertJournalMatches } from './test-ledger.mjs';
import { OmsBusinessError } from '../lib/oms-common.ts';
import {
  approvePurchaseOrder,
  createPurchaseOrder,
  receiveGoodsReceipt,
  sendPurchaseOrder,
  submitPurchaseOrder,
} from '../lib/purchasing.ts';
import {
  cancelSalesOrder,
  completeSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
} from '../lib/sales-dispatch.ts';
import {
  createDamageRecord,
  createSalesReturn,
  replenishOrderReservations,
  writeOffDamageRecord,
  writeOffSalesReturnDamaged,
} from '../lib/returns-damage.ts';

const target = testDbTarget();
const poolOptions = {
  connectionString: target.connectionString,
  max: 1,
  connectionTimeoutMillis: 5000,
  onConnect: client => verifyTestDb(client, target),
};
const poolA = new pg.Pool({ ...poolOptions, application_name: 'm6_sql_a' });
const poolB = new pg.Pool({ ...poolOptions, application_name: 'm6_sql_b' });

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
    'damage_records',
    'sales_returns',
    'sales_return_items',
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
  await assert.rejects(operation, err => err?.code === code, `Kỳ vọng mã lỗi ${code}`);
  assert.deepEqual(await writtenState(), before, `Thao tác lỗi ${code} không được làm đổi DB`);
}

async function getSkuInfo(sku) {
  const { rows: [row] } = await poolA.query(
    `SELECT p.id AS product_id, p.sku, pu.id AS unit_id,
       b.on_hand_qty AS h, b.reserved_qty AS r, b.quarantine_qty AS q, b.returned_damaged_qty AS d,
       (b.on_hand_qty - b.quarantine_qty - b.reserved_qty) AS available
     FROM products p
     JOIN product_units pu ON pu.product_id = p.id AND pu.base_qty_per_unit = 1
     JOIN inventory_balances b ON b.product_id = p.id
     WHERE p.sku = $1`,
    [sku],
  );
  assert.ok(row, `Thiếu SKU ${sku}`);
  return row;
}

async function createAndShipOrder(customerId, unitId, qty, { complete = true, shipTo = 'M6 Test' } = {}) {
  const order = await createDraftOrder(poolA, 'SALES', {
    channel: 'WHOLESALE',
    customerId,
    shipToAddress: shipTo,
    billToAddress: shipTo,
    items: [{ productUnitId: unitId, inputQty: qty, pricePerInputUnit: 10000 }],
  });
  const confirmed = await confirmSalesOrder(poolA, 'SALES', order.orderId);
  assert.equal(confirmed.ok, true);
  await startPackingOrder(poolA, 'WAREHOUSE', order.orderId);
  const dispatched = await dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, {
    carrierMethod: 'Xe tải M6',
    trackingCode: `M6-${order.orderCode}`,
  });
  if (complete) {
    await completeSalesOrder(poolA, 'WAREHOUSE', order.orderId);
  }
  const { rows: [doc] } = await poolA.query(
    `SELECT s.id AS shipment_id, s.shipment_code, si.id AS shipment_item_id,
       si.sales_order_item_id, inv.id AS invoice_id, inv.invoice_code
     FROM shipments s
     JOIN shipment_items si ON si.shipment_id = s.id
     JOIN invoices inv ON inv.sales_order_id = s.sales_order_id
     WHERE s.sales_order_id = $1`,
    [order.orderId],
  );
  return { ...order, ...confirmed, ...dispatched, ...doc };
}

async function raceOnRow(table, id, queryFragment, operationA, operationB) {
  assert.ok(['sales_orders', 'damage_records', 'sales_returns'].includes(table));
  const gate = await connectTestDb();
  let watcher;
  let attempts = [];
  try {
    watcher = await connectTestDb();
    await gate.query('BEGIN');
    const { rowCount } = await gate.query(`SELECT id FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
    assert.equal(rowCount, 1);
    const [{ rows: [a] }, { rows: [b] }] = await Promise.all([
      poolA.query('SELECT pg_backend_pid() AS pid'),
      poolB.query('SELECT pg_backend_pid() AS pid'),
    ]);
    attempts = [operationA(), operationB()];
    const settled = Promise.allSettled(attempts);
    const deadline = Date.now() + 5000;
    let blocked;
    do {
      ({ rows: blocked } = await watcher.query(
        `SELECT pid, wait_event, pg_blocking_pids(pid) AS blockers
         FROM pg_stat_activity
         WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'
           AND query LIKE $2 AND query LIKE '%FOR UPDATE%'
           AND cardinality(pg_blocking_pids(pid)) > 0
         ORDER BY pid`,
        [[a.pid, b.pid], `%${queryFragment}%`],
      ));
      if (blocked.length === 2) break;
      await delay(25);
    } while (Date.now() < deadline);
    assert.equal(blocked.length, 2, `Cần thấy cả hai kết nối cùng chờ khóa (${table})`);
    assert.ok(blocked.some(row => row.blockers.includes(gate.processID)));
    console.log(`Lock waits ${table}: ${JSON.stringify(blocked)}`);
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

  // =========================================================================
  // 1. R1 -> R2 (R-A: H=8 -> xuất 4 -> trả 3 tốt + 1 hỏng -> hủy 1 hoàn hỏng)
  // =========================================================================
  {
    const ra = await getSkuInfo('R-A');
    assert.deepEqual({ h: ra.h, r: ra.r, q: ra.q, d: ra.d }, { h: 8, r: 0, q: 0, d: 0 });

    const shipped = await createAndShipOrder(customer.id, ra.unit_id, 4);
    let bal = await getSkuInfo('R-A');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 4, r: 0, q: 0, d: 0, available: 4 });

    const { rows: [invBefore] } = await poolA.query('SELECT id, invoice_code, total_amount, status, voided_at FROM invoices WHERE id = $1', [shipped.invoice_id]);

    // Sai vai trò không được ghi trả
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'SALES', shipped.shipment_id, {
        items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 1 }],
      }),
      'FORBIDDEN_ROLE',
    );
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'MANAGER', shipped.shipment_id, {
        items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 1 }],
      }),
      'FORBIDDEN_ROLE',
    );

    const ret = await createSalesReturn(poolA, 'WAREHOUSE', shipped.shipment_id, {
      idempotencyKey: 'm6-ra-return-1',
      note: 'Trả mẫu R-A',
      items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 1, reason: '1 chai móp' }],
    });
    assert.equal(ret.alreadyRecorded, false);

    bal = await getSkuInfo('R-A');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 7, r: 0, q: 0, d: 1, available: 7 });

    // Đơn chuyển RETURNED; Invoice giữ nguyên ID, mã, tiền và ISSUED
    const { rows: [ordAfter] } = await poolA.query('SELECT status FROM sales_orders WHERE id = $1', [shipped.orderId]);
    assert.equal(ordAfter.status, 'RETURNED');
    const { rows: [invAfter] } = await poolA.query('SELECT id, invoice_code, total_amount, status, voided_at FROM invoices WHERE id = $1', [shipped.invoice_id]);
    assert.deepEqual(invAfter, invBefore);
    assert.equal(invAfter.status, 'ISSUED');

    // Gửi lại cùng idempotencyKey + cùng nội dung -> alreadyRecorded, DB giữ nguyên
    const snapBeforeReplay = await writtenState();
    const replayed = await createSalesReturn(poolA, 'WAREHOUSE', shipped.shipment_id, {
      idempotencyKey: 'm6-ra-return-1',
      note: 'Trả mẫu R-A',
      items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 1, reason: '1 chai móp' }],
    });
    assert.equal(replayed.alreadyRecorded, true);
    assert.equal(replayed.returnCode, ret.returnCode);
    assert.deepEqual(await writtenState(), snapBeforeReplay);

    // Gửi lại cùng idempotencyKey nhưng đổi nội dung -> xung đột rõ ràng, DB giữ nguyên
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', shipped.shipment_id, {
        idempotencyKey: 'm6-ra-return-1',
        note: 'Trả mẫu R-A',
        items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 2, damagedBaseQty: 2, reason: 'Đổi số' }],
      }),
      'RETURN_REPLAY_CONFLICT',
    );
    // Gửi lần khác với nội dung khác hoặc cùng nội dung nhưng khác key -> bị từ chối, không tạo phiếu thứ 2
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', shipped.shipment_id, {
        idempotencyKey: 'm6-ra-return-other-key',
        items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 4, damagedBaseQty: 0 }],
      }),
      'RETURN_REPLAY_CONFLICT',
    );
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', shipped.shipment_id, {
        note: 'Trả mẫu R-A',
        items: [{ shipmentItemId: shipped.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 1, reason: '1 chai móp' }],
      }),
      'RETURN_ALREADY_EXISTS',
    );

    // R2: Sai vai trò không được tất toán khu hoàn
    await rejectedWithoutChange(() => writeOffSalesReturnDamaged(poolA, 'WAREHOUSE', ret.returnId), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => writeOffSalesReturnDamaged(poolA, 'SALES', ret.returnId), 'FORBIDDEN_ROLE');

    // Manager tất toán phần hỏng của đúng phiếu trả R-A -> D từ 1 về 0, H=7 giữ nguyên, không tạo damage_records
    const dmgCountBefore = (await poolA.query('SELECT count(*)::int AS c FROM damage_records')).rows[0].c;
    const wo = await writeOffSalesReturnDamaged(poolA, 'MANAGER', ret.returnId, 'Duyệt hủy R-A');
    assert.equal(wo.alreadyWrittenOff, false);
    assert.deepEqual(wo.settledByProduct.map(s => ({ sku: s.sku, qtyBase: s.qtyBase })), [{ sku: 'R-A', qtyBase: 1 }]);
    assert.equal((await poolA.query('SELECT count(*)::int AS c FROM damage_records')).rows[0].c, dmgCountBefore);

    bal = await getSkuInfo('R-A');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 7, r: 0, q: 0, d: 0, available: 7 });

    // Gửi lặp duyệt hủy khu hoàn -> không sinh delta mới
    const beforeWoReplay = await writtenState();
    const wo2 = await writeOffSalesReturnDamaged(poolA, 'MANAGER', ret.returnId, 'Gửi lặp');
    assert.equal(wo2.alreadyWrittenOff, true);
    assert.deepEqual(await writtenState(), beforeWoReplay);
    console.log(`PASS R1->R2 SQL (${shipped.orderCode}/${shipped.shipment_code}/${ret.returnCode}): H=7, D=1->0, V=7.`);
  }

  // =========================================================================
  // 2. Ca nhận một phần (R-PART) + Ca hai phiếu trả cùng SKU (R-MULTI) + kiểm âm trả
  // =========================================================================
  {
    const rp = await getSkuInfo('R-PART');
    const shippedPart = await createAndShipOrder(customer.id, rp.unit_id, 5, { complete: false }); // SHIPPED (chưa Completed)

    // Trả khi đơn chưa xuất (Draft/Confirmed/Packing/Cancelled) -> từ chối
    const draftNotShipped = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'A', billToAddress: 'B',
      items: [{ productUnitId: rp.unit_id, inputQty: 1 }],
    });
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', draftNotShipped.orderId, {
        items: [{ shipmentItemId: shippedPart.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 0 }],
      }),
      'NOT_FOUND',
    );

    // Trả một phần: xuất 5, nhận về 2 tốt + 1 hỏng (2 chưa về không tự điền)
    const retPart = await createSalesReturn(poolA, 'WAREHOUSE', shippedPart.shipment_id, {
      items: [{ shipmentItemId: shippedPart.shipment_item_id, sellableBaseQty: 2, damagedBaseQty: 1 }],
    });
    const rpAfter = await getSkuInfo('R-PART');
    assert.deepEqual({ h: rpAfter.h, r: rpAfter.r, q: rpAfter.q, d: rpAfter.d, available: rpAfter.available }, { h: 5, r: 0, q: 0, d: 1, available: 5 });

    // Hai phiếu trả trên cùng SKU R-MULTI: chứng minh R2 chỉ trừ đúng phần hỏng của phiếu trả được chọn
    const rm = await getSkuInfo('R-MULTI');
    const s1 = await createAndShipOrder(customer.id, rm.unit_id, 4);
    const s2 = await createAndShipOrder(customer.id, rm.unit_id, 4);

    // Kiểm âm nâng cao trên s1/s2 trước khi trả s1/s2:
    // - Trả nhầm shipment_item_id của s2 vào đầu phiếu trả s1
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, {
        items: [{ shipmentItemId: s2.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 0 }],
      }),
      'INVALID_SHIPMENT_LINE',
    );
    // - Phiếu rỗng, lượng âm, tổng 0+0, vượt dòng xuất (kể cả trùng ID trong 1 payload)
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, { items: [] }),
      'INVALID_INPUT',
    );
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, {
        items: [{ shipmentItemId: s1.shipment_item_id, sellableBaseQty: 0, damagedBaseQty: 0 }],
      }),
      'INVALID_INPUT',
    );
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, {
        items: [{ shipmentItemId: s1.shipment_item_id, sellableBaseQty: -1, damagedBaseQty: 2 }],
      }),
      'INVALID_INPUT',
    );
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, {
        items: [{ shipmentItemId: s1.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 2 }],
      }),
      'OVER_RETURN',
    );
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, {
        items: [
          { shipmentItemId: s1.shipment_item_id, sellableBaseQty: 2, damagedBaseQty: 0 },
          { shipmentItemId: s1.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 2 },
        ],
      }),
      'OVER_RETURN',
    );

    // Kiểm tra phiếu trả nhiều dòng: dòng đầu đúng, dòng sau sai -> cả giao dịch thất bại
    const multiOrder = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'Multi', billToAddress: 'Multi',
      items: [
        { productUnitId: rm.unit_id, inputQty: 1 },
        { productUnitId: rp.unit_id, inputQty: 1 },
      ],
    });
    await confirmSalesOrder(poolA, 'SALES', multiOrder.orderId);
    await startPackingOrder(poolA, 'WAREHOUSE', multiOrder.orderId);
    await dispatchSalesOrder(poolA, 'WAREHOUSE', multiOrder.orderId, { carrierMethod: 'Xe tải' });
    const { rows: multiShipItems } = await poolA.query(
      `SELECT si.id, si.shipment_id, p.sku
       FROM shipment_items si
       JOIN shipments s ON s.id = si.shipment_id
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE s.sales_order_id = $1
       ORDER BY p.sku`,
      [multiOrder.orderId],
    );
    assert.equal(multiShipItems.length, 2);
    await rejectedWithoutChange(
      () => createSalesReturn(poolA, 'WAREHOUSE', multiShipItems[0].shipment_id, {
        items: [
          { shipmentItemId: multiShipItems[0].id, sellableBaseQty: 1, damagedBaseQty: 0 }, // dòng 1 hợp lệ
          { shipmentItemId: multiShipItems[1].id, sellableBaseQty: 1, damagedBaseQty: 1 }, // dòng 2 vượt (1+1 > 1)
        ],
      }),
      'OVER_RETURN',
    );

    // Thực trả hai phiếu trên R-MULTI: s1 trả (1 tốt + 2 hỏng) tách làm 2 dòng hợp lệ cùng shipment_item_id; s2 trả (1 tốt + 3 hỏng)
    const retM1 = await createSalesReturn(poolA, 'WAREHOUSE', s1.shipment_id, {
      items: [
        { shipmentItemId: s1.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 0, reason: 'Tốt' },
        { shipmentItemId: s1.shipment_item_id, sellableBaseQty: 0, damagedBaseQty: 2, reason: 'Vỡ nắp' },
      ],
    });
    const retM2 = await createSalesReturn(poolA, 'WAREHOUSE', s2.shipment_id, {
      items: [{ shipmentItemId: s2.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 3, reason: 'Ẩm thùng' }],
    });
    assert.equal((await getSkuInfo('R-MULTI')).d, 5); // 2 + 3

    // Tất toán CHỈ retM1 -> D chỉ giảm từ 5 xuống 3 (không đụng phần 3 của retM2!)
    await writeOffSalesReturnDamaged(poolA, 'MANAGER', retM1.returnId, 'Chỉ hủy phiếu 1');
    assert.equal((await getSkuInfo('R-MULTI')).d, 3);
    // Tất toán retM1 lần nữa -> vẫn D = 3
    await writeOffSalesReturnDamaged(poolA, 'MANAGER', retM1.returnId);
    assert.equal((await getSkuInfo('R-MULTI')).d, 3);
    // Tất toán retM2 -> D về 0
    await writeOffSalesReturnDamaged(poolA, 'MANAGER', retM2.returnId);
    assert.equal((await getSkuInfo('R-MULTI')).d, 0);
    console.log(`PASS R-PART (${retPart.returnCode}) & R-MULTI (${retM1.returnCode}, ${retM2.returnCode}): tách D theo từng phiếu.`);
  }

  // =========================================================================
  // 3. X3: Ca liên tục X-HONG + đa đơn X-ALLOC + kiểm âm & hủy đơn thiếu giữ
  // =========================================================================
  {
    const xh = await getSkuInfo('X-HONG');
    assert.deepEqual({ h: xh.h, r: xh.r, q: xh.q, d: xh.d }, { h: 10, r: 0, q: 0, d: 0 });

    const order8 = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'X-HONG', billToAddress: 'X-HONG',
      items: [{ productUnitId: xh.unit_id, inputQty: 8, pricePerInputUnit: 10000 }],
    });
    const conf8 = await confirmSalesOrder(poolA, 'SALES', order8.orderId);
    assert.equal(conf8.ok, true);
    await startPackingOrder(poolA, 'WAREHOUSE', order8.orderId);
    assert.deepEqual(
      { h: (await getSkuInfo('X-HONG')).h, r: (await getSkuInfo('X-HONG')).r, available: (await getSkuInfo('X-HONG')).available },
      { h: 10, r: 8, available: 2 },
    );

    // Sai vai trò & vượt H - Q bị từ chối
    await rejectedWithoutChange(() => createDamageRecord(poolA, 'SALES', { productId: xh.product_id, qtyBase: 1, reason: 'Sai vai' }), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => createDamageRecord(poolA, 'MANAGER', { productId: xh.product_id, qtyBase: 1, reason: 'Sai vai' }), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => createDamageRecord(poolA, 'WAREHOUSE', { productId: xh.product_id, qtyBase: 11, reason: 'Vượt H-Q' }), 'INSUFFICIENT_GOOD_STOCK');

    // Cách ly 5 -> H=10, Q=5, R=5, V=0; nhả 3 trên đúng dòng bán
    const dmg = await createDamageRecord(poolA, 'WAREHOUSE', {
      productId: xh.product_id,
      qtyBase: 5,
      reason: 'Vỡ thùng khi kiểm tra',
    });
    assert.equal(dmg.totalReleasedQty, 3);
    assert.equal(dmg.releasedLines.length, 1);
    assert.equal(dmg.releasedLines[0].shortageQty, 3);

    let bal = await getSkuInfo('X-HONG');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 10, r: 5, q: 5, d: 0, available: 0 });

    // Thử cách ly thêm 6 (> H - Q = 5) bị từ chối
    await rejectedWithoutChange(() => createDamageRecord(poolA, 'WAREHOUSE', { productId: xh.product_id, qtyBase: 6, reason: 'Vượt Q' }), 'INSUFFICIENT_GOOD_STOCK');

    // Thử giữ bù khi V=0 bị từ chối; thử bàn giao khi thiếu giữ bị từ chối
    await rejectedWithoutChange(() => replenishOrderReservations(poolA, 'WAREHOUSE', order8.orderId), 'NO_AVAILABLE_STOCK');
    await rejectedWithoutChange(() => replenishOrderReservations(poolA, 'SALES', order8.orderId), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(
      () => dispatchSalesOrder(poolA, 'WAREHOUSE', order8.orderId, { carrierMethod: 'Xe tải' }),
      'INSUFFICIENT_RESERVATION',
    );

    // Sai vai trò duyệt hủy bị từ chối; Manager duyệt hủy 5 -> H=5, Q=0, R=5, V=0, D=0
    await rejectedWithoutChange(() => writeOffDamageRecord(poolA, 'WAREHOUSE', dmg.damageId), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => writeOffDamageRecord(poolA, 'SALES', dmg.damageId), 'FORBIDDEN_ROLE');

    const woDmg = await writeOffDamageRecord(poolA, 'MANAGER', dmg.damageId, 'Đã tiêu hủy 5 chai');
    assert.equal(woDmg.alreadyWrittenOff, false);
    bal = await getSkuInfo('X-HONG');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 5, r: 5, q: 0, d: 0, available: 0 });

    // Gửi lại duyệt hủy không hủy lần hai
    const snapBeforeWoDup = await writtenState();
    const woDmgDup = await writeOffDamageRecord(poolA, 'MANAGER', dmg.damageId);
    assert.equal(woDmgDup.alreadyWrittenOff, true);
    assert.deepEqual(await writtenState(), snapBeforeWoDup);

    // Nhập bù 3 qua luồng PO thật của M5 -> H=8, R=5, V=3
    const po = await createPurchaseOrder(poolA, 'WAREHOUSE', {
      supplierId: supplier.id,
      reason: 'Mua bù X-HONG',
      items: [{ productUnitId: xh.unit_id, inputQty: 3 }],
    });
    await submitPurchaseOrder(poolA, 'WAREHOUSE', po.poId);
    await approvePurchaseOrder(poolA, 'MANAGER', po.poId);
    await sendPurchaseOrder(poolA, 'WAREHOUSE', po.poId);
    const { rows: [poLine] } = await poolA.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [po.poId]);
    await receiveGoodsReceipt(poolA, 'WAREHOUSE', po.poId, {
      items: [{ poItemId: poLine.id, receivedUnitId: xh.unit_id, inputQty: 3 }],
    });
    bal = await getSkuInfo('X-HONG');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 8, r: 5, q: 0, d: 0, available: 3 });

    // Kho giữ bù 3 -> R=8, V=0, không cấp thêm invoice
    const rep = await replenishOrderReservations(poolA, 'WAREHOUSE', order8.orderId);
    assert.equal(rep.alreadySatisfied, false);
    assert.equal(rep.reservedTotalAdded, 3);
    assert.equal(rep.remainingShortages.length, 0);
    bal = await getSkuInfo('X-HONG');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 8, r: 8, q: 0, d: 0, available: 0 });
    assert.equal((await poolA.query('SELECT count(*)::int AS c FROM invoices WHERE sales_order_id = $1', [order8.orderId])).rows[0].c, 1);

    // Bấm giữ bù lần nữa -> không giữ vượt nhu cầu
    const snapBeforeRepDup = await writtenState();
    const repDup = await replenishOrderReservations(poolA, 'WAREHOUSE', order8.orderId);
    assert.equal(repDup.alreadySatisfied, true);
    assert.deepEqual(await writtenState(), snapBeforeRepDup);

    // Bàn giao đủ 8 -> H=R=Q=D=V=0
    const shipped8 = await dispatchSalesOrder(poolA, 'WAREHOUSE', order8.orderId, { carrierMethod: 'Xe tải X-HONG' });
    bal = await getSkuInfo('X-HONG');
    assert.deepEqual({ h: bal.h, r: bal.r, q: bal.q, d: bal.d, available: bal.available }, { h: 0, r: 0, q: 0, d: 0, available: 0 });
    console.log(`PASS X-HONG SQL: ${order8.orderCode}/${dmg.damageCode}/${po.poCode}/${shipped8.shipmentCode} -> H=R=Q=D=V=0.`);
  }

  // Ca bổ sung đa đơn X-ALLOC: H=10, 2 đơn giữ 4 và 4; cách ly không ảnh hưởng giữ; cách ly 5 giữ đơn sớm 4, đơn muộn còn 1 thiếu 3; hủy đơn thiếu giữ chỉ nhả 1 + Void invoice
  {
    const xa = await getSkuInfo('X-ALLOC');
    const oEarly = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'Early', billToAddress: 'Early',
      items: [{ productUnitId: xa.unit_id, inputQty: 4 }],
    });
    await confirmSalesOrder(poolA, 'SALES', oEarly.orderId);
    await delay(15);
    const oLate = await createDraftOrder(poolA, 'SALES', {
      channel: 'ECOMMERCE', externalOrderRef: 'XA-LATE', customerId: customer.id, shipToAddress: 'Late', billToAddress: 'Late',
      items: [{ productUnitId: xa.unit_id, inputQty: 4 }],
    });
    const oLateConf = await confirmSalesOrder(poolA, 'SALES', oLate.orderId);
    assert.equal(oLateConf.ok, true);

    // Cách ly 1 (R=8, Q_mới=1 <= H=10 -> không ảnh hưởng giữ nào!)
    const dmgNoRelease = await createDamageRecord(poolA, 'WAREHOUSE', {
      productId: xa.product_id, qtyBase: 1, reason: 'Hỏng nhẹ không chạm giữ',
    });
    assert.equal(dmgNoRelease.totalReleasedQty, 0);
    assert.equal((await getSkuInfo('X-ALLOC')).r, 8);

    // Cách ly thêm 4 (Q_mới = 5 -> needToRelease = 8 + 5 - 10 = 3 -> nhả 3 ở đơn muộn oLate!)
    const dmgRelease3 = await createDamageRecord(poolA, 'WAREHOUSE', {
      productId: xa.product_id, qtyBase: 4, reason: 'Hỏng thêm 4',
    });
    assert.equal(dmgRelease3.totalReleasedQty, 3);
    assert.equal(dmgRelease3.releasedLines[0].orderCode, oLate.orderCode);
    assert.equal(dmgRelease3.releasedLines[0].remainingReservedQty, 1);
    assert.equal(dmgRelease3.releasedLines[0].shortageQty, 3);

    // Xác minh đơn sớm vẫn giữ đủ 4, không có movement RELEASE
    const { rows: [earlyHeld] } = await poolA.query(
      `SELECT COALESCE(SUM(sm.qty_delta), 0)::int AS held
       FROM sales_order_items soi
       JOIN stock_movements sm ON sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
       WHERE soi.sales_order_id = $1`,
      [oEarly.orderId],
    );
    assert.equal(earlyHeld.held, 4);

    // Không cho StartPacking trên đơn oLate khi đang thiếu giữ
    await rejectedWithoutChange(() => startPackingOrder(poolA, 'WAREHOUSE', oLate.orderId), 'INSUFFICIENT_RESERVATION');

    // Hủy đơn oLate đang thiếu giữ (còn giữ 1/4) -> chỉ nhả đúng 1 và Void invoice
    const cancelLate = await cancelSalesOrder(poolA, 'SALES', oLate.orderId);
    assert.equal(cancelLate.invoiceCode, oLateConf.invoiceCode);
    assert.equal(cancelLate.invoiceStatus, 'VOID');
    assert.deepEqual(cancelLate.releasedByProduct.map(x => ({ sku: x.sku, releasedQty: x.releasedQty })), [{ sku: 'X-ALLOC', releasedQty: 1 }]);
    const balAfter = await getSkuInfo('X-ALLOC');
    assert.deepEqual({ h: balAfter.h, r: balAfter.r, q: balAfter.q, d: balAfter.d, available: balAfter.available }, { h: 10, r: 4, q: 5, d: 0, available: 1 });
    console.log(`PASS X-ALLOC SQL: bảo toàn đơn sớm ${oEarly.orderCode} (4), nhả đơn muộn ${oLate.orderCode} (còn 1), hủy chỉ nhả 1 + Void ${oLateConf.invoiceCode}.`);
  }

  // =========================================================================
  // 4. Tranh chấp đồng thời thật trên PostgreSQL (PIDs + pg_stat_activity)
  // =========================================================================
  {
    // 4a. Hai lần nhận trả cùng shipment
    const rr = await getSkuInfo('R-RACE');
    const shipRace = await createAndShipOrder(customer.id, rr.unit_id, 4);
    const [retA, retB] = await raceOnRow(
      'sales_orders',
      shipRace.orderId,
      'FROM sales_orders',
      () => createSalesReturn(poolA, 'WAREHOUSE', shipRace.shipment_id, {
        idempotencyKey: 'race-ret-a',
        items: [{ shipmentItemId: shipRace.shipment_item_id, sellableBaseQty: 3, damagedBaseQty: 1 }],
      }),
      () => createSalesReturn(poolB, 'WAREHOUSE', shipRace.shipment_id, {
        idempotencyKey: 'race-ret-b',
        items: [{ shipmentItemId: shipRace.shipment_item_id, sellableBaseQty: 2, damagedBaseQty: 2 }],
      }),
    );
    assert.equal([retA, retB].filter(r => r.status === 'fulfilled').length, 1);
    assert.equal([retA, retB].filter(r => r.status === 'rejected').length, 1);
    assert.equal(
      (await poolA.query('SELECT count(*)::int AS c FROM sales_returns WHERE shipment_id = $1', [shipRace.shipment_id])).rows[0].c,
      1,
    );
    const winnerRet = retA.status === 'fulfilled' ? retA.value : retB.value;

    // 4b. Hai lệnh duyệt hủy cùng phiếu trả
    const [woRetA, woRetB] = await raceOnRow(
      'sales_returns',
      winnerRet.returnId,
      'FROM sales_returns',
      () => writeOffSalesReturnDamaged(poolA, 'MANAGER', winnerRet.returnId, 'A'),
      () => writeOffSalesReturnDamaged(poolB, 'MANAGER', winnerRet.returnId, 'B'),
    );
    assert.equal(woRetA.status, 'fulfilled');
    assert.equal(woRetB.status, 'fulfilled');
    assert.equal([woRetA.value.alreadyWrittenOff, woRetB.value.alreadyWrittenOff].filter(x => !x).length, 1);
    assert.equal((await getSkuInfo('R-RACE')).d, 0);
    console.log(`PASS R-RACE concurrency: return=${winnerRet.returnCode}, 1 phiếu trả & 1 lần write-off.`);
  }

  {
    // 4c. Cách ly tranh bàn giao trên cùng SKU (X-M6-RACE: H=10)
    const xr = await getSkuInfo('X-M6-RACE');
    const packOrder = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'Race Dispatch', billToAddress: 'Race Dispatch',
      items: [{ productUnitId: xr.unit_id, inputQty: 6 }],
    });
    await confirmSalesOrder(poolA, 'SALES', packOrder.orderId);
    await startPackingOrder(poolA, 'WAREHOUSE', packOrder.orderId);

    const [dmgOutcome, dispOutcome] = await raceOnRow(
      'sales_orders',
      packOrder.orderId,
      'FROM sales_orders',
      () => createDamageRecord(poolA, 'WAREHOUSE', { productId: xr.product_id, qtyBase: 5, reason: 'Race vs Dispatch' }),
      () => dispatchSalesOrder(poolB, 'WAREHOUSE', packOrder.orderId, { carrierMethod: 'Xe tải race' }),
    );
    // Cả hai thứ tự tuần tự đều hợp lệ:
    // - Nếu damage thắng: dispatch bị từ chối (INSUFFICIENT_RESERVATION) vì 6 chỉ còn giữ 5
    // - Nếu dispatch thắng: H còn 4 < 5, nên damage bị từ chối (INSUFFICIENT_GOOD_STOCK)
    assert.equal([dmgOutcome, dispOutcome].filter(r => r.status === 'fulfilled').length, 1);
    assert.equal([dmgOutcome, dispOutcome].filter(r => r.status === 'rejected').length, 1);
    const xrAfterDisp = await getSkuInfo('X-M6-RACE');
    assert.ok(xrAfterDisp.available >= 0 && xrAfterDisp.r + xrAfterDisp.q <= xrAfterDisp.h);

    // Đưa X-M6-RACE về sạch trạng thái cho test kế tiếp (hủy nếu damage thắng và còn Packing, hoặc giải quyết hết)
    if (dmgOutcome.status === 'fulfilled') {
      await cancelSalesOrder(poolA, 'SALES', packOrder.orderId);
      await writeOffDamageRecord(poolA, 'MANAGER', dmgOutcome.value.damageId);
    }
    const xrClean = await getSkuInfo('X-M6-RACE');
    // Bổ sung tồn về lại 10 để chạy test 4d (quarantine vs confirm + retry) & 4e (two writeOffDamageRecord)
    if (xrClean.h < 10) {
      const topup = 10 - xrClean.h;
      const poTop = await createPurchaseOrder(poolA, 'WAREHOUSE', {
        supplierId: supplier.id, items: [{ productUnitId: xr.unit_id, inputQty: topup }],
      });
      await submitPurchaseOrder(poolA, 'WAREHOUSE', poTop.poId);
      await approvePurchaseOrder(poolA, 'MANAGER', poTop.poId);
      await sendPurchaseOrder(poolA, 'WAREHOUSE', poTop.poId);
      const { rows: [lineTop] } = await poolA.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [poTop.poId]);
      await receiveGoodsReceipt(poolA, 'WAREHOUSE', poTop.poId, { items: [{ poItemId: lineTop.id, receivedUnitId: xr.unit_id, inputQty: topup }] });
    }
    assert.deepEqual(
      { h: (await getSkuInfo('X-M6-RACE')).h, r: (await getSkuInfo('X-M6-RACE')).r, q: (await getSkuInfo('X-M6-RACE')).q },
      { h: 10, r: 0, q: 0 },
    );

    // 4d. Cách ly tranh Xác nhận đơn mới (chứng minh rollback & retry khi có đơn mới vừa confirm cùng SKU!)
    const oFirst = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'First', billToAddress: 'First',
      items: [{ productUnitId: xr.unit_id, inputQty: 4 }],
    });
    await confirmSalesOrder(poolA, 'SALES', oFirst.orderId);
    const oNew = await createDraftOrder(poolB, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'New Concurrent', billToAddress: 'New Concurrent',
      items: [{ productUnitId: xr.unit_id, inputQty: 5 }],
    });

    const gate = await connectTestDb();
    let watcher;
    let dmgAttempt;
    try {
      watcher = await connectTestDb();
      await gate.query('BEGIN');
      await gate.query('SELECT id FROM sales_orders WHERE id = $1 FOR UPDATE', [oFirst.orderId]);
      const { rows: [aPid] } = await poolA.query('SELECT pg_backend_pid() AS pid');

      dmgAttempt = createDamageRecord(poolA, 'WAREHOUSE', {
        productId: xr.product_id, qtyBase: 5, reason: 'Concurrent confirm retry test',
      });
      const deadline = Date.now() + 5000;
      let blocked;
      do {
        ({ rows: blocked } = await watcher.query(
          `SELECT pid, wait_event, pg_blocking_pids(pid) AS blockers
           FROM pg_stat_activity
           WHERE pid = $1 AND wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0`,
          [aPid.pid],
        ));
        if (blocked.length === 1) break;
        await delay(25);
      } while (Date.now() < deadline);
      assert.equal(blocked.length, 1, 'Cần thấy createDamageRecord đang chờ khóa oFirst');
      assert.ok(blocked[0].blockers.includes(gate.processID));

      // Trong lúc createDamageRecord đang kẹt ở oFirst, poolB xác nhận oNew (5 chai)!
      const oNewConfirmed = await confirmSalesOrder(poolB, 'SALES', oNew.orderId);
      assert.equal(oNewConfirmed.ok, true);
      console.log(`Lock wait Quarantine vs Confirm: damage PID=${aPid.pid} blocked by ${gate.processID} while ${oNew.orderCode} confirmed.`);

      await gate.query('ROLLBACK');
      const dmgRes = await dmgAttempt;
      // Sau khi rollback và retry dưới khóa, oFirst vẫn giữ đủ 4, oNew bị nhả 4 (còn giữ 1, thiếu 4)!
      assert.equal(dmgRes.totalReleasedQty, 4);
      assert.equal(dmgRes.releasedLines.length, 1);
      assert.equal(dmgRes.releasedLines[0].orderCode, oNew.orderCode);
      assert.equal(dmgRes.releasedLines[0].remainingReservedQty, 1);
      assert.equal(dmgRes.releasedLines[0].shortageQty, 4);

      const balAfterRetry = await getSkuInfo('X-M6-RACE');
      assert.deepEqual({ h: balAfterRetry.h, r: balAfterRetry.r, q: balAfterRetry.q, available: balAfterRetry.available }, { h: 10, r: 5, q: 5, available: 0 });

      // 4e. Hai lệnh duyệt hủy cùng damage_record
      const [woA, woB] = await raceOnRow(
        'damage_records',
        dmgRes.damageId,
        'FROM damage_records',
        () => writeOffDamageRecord(poolA, 'MANAGER', dmgRes.damageId, 'A'),
        () => writeOffDamageRecord(poolB, 'MANAGER', dmgRes.damageId, 'B'),
      );
      assert.equal(woA.status, 'fulfilled');
      assert.equal(woB.status, 'fulfilled');
      assert.equal([woA.value.alreadyWrittenOff, woB.value.alreadyWrittenOff].filter(x => !x).length, 1);
      const balFinalRace = await getSkuInfo('X-M6-RACE');
      assert.deepEqual({ h: balFinalRace.h, r: balFinalRace.r, q: balFinalRace.q, available: balFinalRace.available }, { h: 5, r: 5, q: 0, available: 0 });
      console.log(`PASS X-M6-RACE retry + write-off concurrency: ${dmgRes.damageCode}, oFirst=4, oNew=1/5.`);
    } finally {
      await gate.end().catch(() => {});
      await Promise.allSettled([dmgAttempt].filter(Boolean));
      await watcher?.end();
    }
  }

  // =========================================================================
  // 5. Gây lỗi có kiểm soát sau khi bắt đầu ghi phiếu trả & cách ly -> kiểm rollback
  // =========================================================================
  {
    const rr = await getSkuInfo('R-RACE');
    const shipRb = await createAndShipOrder(customer.id, rr.unit_id, 2);

    await poolA.query(`
      CREATE FUNCTION m6_fail_return_order_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'M6 test injected return order update failure' USING ERRCODE = 'P0001'; END; $$;
      CREATE TRIGGER m6_fail_return_order_update BEFORE UPDATE ON sales_orders
      FOR EACH ROW EXECUTE FUNCTION m6_fail_return_order_update();
    `);
    try {
      await rejectedWithoutChange(
        () => createSalesReturn(poolA, 'WAREHOUSE', shipRb.shipment_id, {
          idempotencyKey: 'm6-rollback-ret',
          items: [{ shipmentItemId: shipRb.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 1 }],
        }),
        'P0001',
      );
    } finally {
      await poolA.query('DROP TRIGGER m6_fail_return_order_update ON sales_orders; DROP FUNCTION m6_fail_return_order_update()');
    }

    // Kiểm rollback sau khi cách ly đã bắt đầu chèn QUARANTINE & RELEASE vào stock_movements (trước khi UPDATE inventory_balances)
    const xa = await getSkuInfo('X-ALLOC'); // hiện có H=10, R=4, Q=5 -> còn 1 chưa cách ly; đặt thêm đơn 2 để có giữ mới
    const oRb = await createDraftOrder(poolA, 'SALES', {
      channel: 'WHOLESALE', customerId: customer.id, shipToAddress: 'RB', billToAddress: 'RB',
      items: [{ productUnitId: xa.unit_id, inputQty: 1 }],
    });
    await confirmSalesOrder(poolA, 'SALES', oRb.orderId); // giờ R=5, Q=5, H=10, V=0; cách ly 1 sẽ phải nhả 1

    await poolA.query(`
      CREATE FUNCTION m6_fail_quarantine_balance() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'M6 test injected quarantine balance failure' USING ERRCODE = 'P0001'; END; $$;
      CREATE TRIGGER m6_fail_quarantine_balance BEFORE UPDATE ON inventory_balances
      FOR EACH ROW EXECUTE FUNCTION m6_fail_quarantine_balance();
    `);
    try {
      await rejectedWithoutChange(
        () => createDamageRecord(poolA, 'WAREHOUSE', {
          productId: xa.product_id, qtyBase: 1, reason: 'Rollback probe', idempotencyKey: 'm6-rollback-dmg',
        }),
        'P0001',
      );
    } finally {
      await poolA.query('DROP TRIGGER m6_fail_quarantine_balance ON inventory_balances; DROP FUNCTION m6_fail_quarantine_balance()');
    }
    console.log('PASS Rollback injection: return & quarantine rollback sạch cả phiếu, số dư và movement.');
  }

  // =========================================================================
  // 6. Mã chứng từ RET/DMG vượt mốc 9.999 không trùng hay bị cắt
  // =========================================================================
  {
    const xa = await getSkuInfo('X-ALLOC');
    await poolA.query("SELECT setval('damage_record_code_seq', 9998, true), setval('sales_return_code_seq', 9998, true)");
    const d9999 = await createDamageRecord(poolA, 'WAREHOUSE', { productId: xa.product_id, qtyBase: 1, reason: 'Seq 9999' });
    assert.equal(d9999.damageCode, 'DMG-9999');

    const rr = await getSkuInfo('R-RACE');
    const s9999 = await createAndShipOrder(customer.id, rr.unit_id, 1);
    const s10000 = await createAndShipOrder(customer.id, rr.unit_id, 1);
    const r9999 = await createSalesReturn(poolA, 'WAREHOUSE', s9999.shipment_id, {
      items: [{ shipmentItemId: s9999.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 0 }],
    });
    const r10000 = await createSalesReturn(poolA, 'WAREHOUSE', s10000.shipment_id, {
      items: [{ shipmentItemId: s10000.shipment_item_id, sellableBaseQty: 1, damagedBaseQty: 0 }],
    });
    assert.equal(r9999.returnCode, 'RET-9999');
    assert.equal(r10000.returnCode, 'RET-10000');
    console.log(`PASS sequence > 9999: ${d9999.damageCode}, ${r9999.returnCode}, ${r10000.returnCode}.`);
  }

  // =========================================================================
  // 7. Đối chiếu sổ kho toàn DB: chênh H/R/Q/D = 0/0/0/0 + giữ theo dòng + nguồn chứng từ
  // =========================================================================
  await assertJournalMatches(poolA);
} finally {
  await poolA.end();
  await poolB.end();
}
