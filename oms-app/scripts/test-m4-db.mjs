import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { needsReorder } from '../lib/format.ts';
import { connectTestDb, testDbTarget, verifyTestDb } from './test-db-target.mjs';
import { assertJournalMatches } from './test-ledger.mjs';
import {
  OmsBusinessError,
  completeSalesOrder,
  confirmSalesOrder,
  createDraftOrder,
  dispatchSalesOrder,
  startPackingOrder,
  updateDraftOrder,
} from '../lib/sales-dispatch.ts';

const target = testDbTarget();
const poolOptions = {
  connectionString: target.connectionString, max: 1, connectionTimeoutMillis: 5000,
  onConnect: client => verifyTestDb(client, target),
};
const poolA = new pg.Pool({ ...poolOptions, application_name: 'm4_x1_a' });
const poolB = new pg.Pool({ ...poolOptions, application_name: 'm4_x1_b' });

async function confirmConcurrently(productId, first, second) {
  const gate = await connectTestDb();
  let watcher;
  let attempts = [];
  try {
    watcher = await connectTestDb();
    await gate.query('BEGIN');
    const { rowCount } = await gate.query('SELECT product_id FROM inventory_balances WHERE product_id = $1 FOR UPDATE', [productId]);
    assert.equal(rowCount, 1);
    const [{ rows: [a] }, { rows: [b] }] = await Promise.all([
      poolA.query('SELECT pg_backend_pid() AS pid'),
      poolB.query('SELECT pg_backend_pid() AS pid'),
    ]);
    attempts = [confirmSalesOrder(poolA, 'SALES', first), confirmSalesOrder(poolB, 'SALES', second)];
    // Observe both *actual* service connections while the harness holds the same stock row.
    const settled = Promise.allSettled(attempts);
    const deadline = Date.now() + 5000;
    let blocked;
    do {
      ({ rows: blocked } = await watcher.query(`SELECT pid, wait_event, pg_blocking_pids(pid) AS blockers
        FROM pg_stat_activity WHERE pid = ANY($1::int[]) AND wait_event_type = 'Lock'
          AND query LIKE '%FROM inventory_balances%' AND query LIKE '%FOR UPDATE%'
          AND cardinality(pg_blocking_pids(pid)) > 0 ORDER BY pid`, [[a.pid, b.pid]]));
      if (blocked.length === 2) break;
      await delay(25);
    } while (Date.now() < deadline);
    assert.equal(blocked.length, 2, 'X1: phải thấy cả hai yêu cầu cùng chờ khóa tồn');
    assert.ok(blocked.some(row => row.blockers.includes(gate.processID)));
    assert.ok(blocked.every(row => row.blockers.every(pid => [a.pid, b.pid, gate.processID].includes(pid))));
    console.log(`X1 khóa tồn: gate PID=${gate.processID}, hai kết nối đang chờ=${JSON.stringify(blocked)}`);
    await gate.query('ROLLBACK');
    const results = await settled;
    return results.map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  } finally {
    await gate.end().catch(() => {});
    await Promise.allSettled(attempts);
    await watcher?.end();
  }
}

function draft(customerId, items) {
  return { channel: 'WHOLESALE', customerId, shipToAddress: 'Kho kiểm M4', billToAddress: 'Hóa đơn kiểm M4', items };
}

async function writtenState() {
  const tables = ['sales_orders', 'sales_order_items', 'invoices', 'shipments', 'shipment_items', 'inventory_balances', 'stock_movements'];
  const { rows: [state] } = await poolA.query('SELECT ' + tables.map(table =>
    `(SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) FROM ${table} t) AS ${table}`).join(','));
  return state;
}

async function rejectedWithoutChange(operation, code) {
  const before = await writtenState();
  await assert.rejects(operation, { code });
  assert.deepEqual(await writtenState(), before);
}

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

    const [resA, resB] = await confirmConcurrently(unit.product_id, draftWholesale.orderId, draftEcom.orderId);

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
    const { rows: statusRows } = await poolA.query(
      'SELECT order_code, status FROM sales_orders WHERE id = ANY($1::uuid[]) ORDER BY status',
      [[draftWholesale.orderId, draftEcom.orderId]],
    );
    assert.deepEqual(statusRows, [
      { order_code: successes[0].orderCode, status: 'CONFIRMED' },
      { order_code: failures[0].orderCode, status: 'DRAFT' },
    ]);

    const { rows: movRows } = await poolA.query(
      "SELECT qty_delta, balance_bucket, ref_id FROM stock_movements WHERE product_id = $1 AND movement_type = 'RESERVE'",
      [unit.product_id],
    );
    assert.deepEqual(movRows, [{ qty_delta: 7, balance_bucket: 'RESERVED', ref_id: successes[0].orderId }]);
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
    const { rows: x2Lines } = await poolA.query(
      `SELECT l.shipped_base_qty FROM shipment_items l JOIN shipments s ON s.id = l.shipment_id
       JOIN sales_order_items soi ON soi.id = l.sales_order_item_id AND soi.sales_order_id = s.sales_order_id
       WHERE s.sales_order_id = $1`, [order.orderId],
    );
    assert.deepEqual(x2Lines, [{ shipped_base_qty: 3 }]);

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
    assert.equal((await poolA.query("SELECT 1 FROM stock_movements WHERE ref_type = 'SALES_ORDER' AND ref_id = $1", [multiDraft.orderId])).rowCount, 0);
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

  // 5. Lỗi có kiểm soát sau khi ghi chứng từ/nhật ký, trước khi ghi số dư.
  {
    const unit = await getUnitBySku('M4-THRESH');
    const input = draft(customerId, [{ productUnitId: unit.id, inputQty: 1 }]);
    const { orderId } = await createDraftOrder(poolA, 'SALES', input);
    const carrier = { carrierMethod: 'Xe tải kiểm rollback' };
    await rejectedWithoutChange(() => confirmSalesOrder(poolA, 'WAREHOUSE', orderId), 'FORBIDDEN_ROLE');
    await rejectedWithoutChange(() => startPackingOrder(poolA, 'WAREHOUSE', orderId), 'INVALID_STATUS');
    await poolA.query(`CREATE FUNCTION m4_test_fail_balance() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'M4 test injected balance failure' USING ERRCODE = 'P0001'; END; $$`);
    async function failUpdate(operation) {
      await poolA.query(`CREATE TRIGGER m4_test_fail_balance BEFORE UPDATE ON inventory_balances
        FOR EACH ROW EXECUTE FUNCTION m4_test_fail_balance()`);
      try {
        await rejectedWithoutChange(operation, 'P0001');
      } finally {
        await poolA.query('DROP TRIGGER m4_test_fail_balance ON inventory_balances');
      }
    }
    try {
      await failUpdate(() => confirmSalesOrder(poolA, 'SALES', orderId));
      assert.equal((await confirmSalesOrder(poolA, 'SALES', orderId)).ok, true);
      await rejectedWithoutChange(() => updateDraftOrder(poolA, 'SALES', orderId, input), 'INVALID_STATUS');
      await rejectedWithoutChange(() => dispatchSalesOrder(poolA, 'WAREHOUSE', orderId, carrier), 'INVALID_STATUS');
      await startPackingOrder(poolA, 'WAREHOUSE', orderId);
      await rejectedWithoutChange(() => completeSalesOrder(poolA, 'WAREHOUSE', orderId), 'INVALID_STATUS');
      await failUpdate(() => dispatchSalesOrder(poolA, 'WAREHOUSE', orderId, carrier));
    } finally {
      await poolA.query('DROP FUNCTION m4_test_fail_balance()');
    }
    console.log('PASS vai trò, trạng thái, rollback xác nhận và bàn giao: chứng từ, số dư, nhật ký không đổi khi bị từ chối.');
  }

  // 6. Ba dòng giống nhau: kiểm poly-reference theo ID, rồi gửi bàn giao lần nữa.
  {
    const sku = 'M4-MULTI-A';
    const unit = await getUnitBySku(sku);
    const item = { productUnitId: unit.id, inputQty: 1 };
    const order = await createDraftOrder(poolA, 'SALES', draft(customerId, [item, item, item]));
    assert.equal((await confirmSalesOrder(poolA, 'SALES', order.orderId)).ok, true);
    await startPackingOrder(poolA, 'WAREHOUSE', order.orderId);
    const carrier = { carrierMethod: 'Xe tải kiểm dòng bán' };
    const result = await dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, carrier);
    const { rows: byLine } = await poolA.query(`SELECT l.id, count(DISTINCT si.id)::int AS items,
        min(si.shipped_base_qty) AS qty,
        count(m.id) FILTER (WHERE m.balance_bucket = 'ON_HAND' AND m.qty_delta = -1)::int AS h,
        count(m.id) FILTER (WHERE m.balance_bucket = 'RESERVED' AND m.qty_delta = -1)::int AS r,
        count(m.id)::int AS moves
      FROM sales_order_items l JOIN shipments s ON s.sales_order_id = l.sales_order_id
      LEFT JOIN shipment_items si ON si.shipment_id = s.id AND si.sales_order_item_id = l.id
      LEFT JOIN stock_movements m ON m.ref_id = s.id AND m.ref_type = 'SHIPMENT'
        AND m.sales_order_item_id = l.id AND m.movement_type = 'SHIP_OUT' AND m.product_id = $2
      WHERE l.sales_order_id = $1 GROUP BY l.id ORDER BY l.id`, [order.orderId, unit.product_id]);
    assert.equal(byLine.length, 3);
    for (const { id, ...measured } of byLine) assert.deepEqual(measured, { items: 1, qty: 1, h: 1, r: 1, moves: 2 }, id);
    const { rows: [totals] } = await poolA.query(`SELECT
        (SELECT count(*)::int FROM shipment_items WHERE shipment_id = s.id) AS items,
        (SELECT count(*)::int FROM stock_movements WHERE ref_type = 'SHIPMENT' AND ref_id = s.id) AS moves
      FROM shipments s WHERE s.sales_order_id = $1`, [order.orderId]);
    assert.deepEqual(totals, { items: 3, moves: 6 });
    assert.deepEqual(await getBalance(sku), { h: 2, r: 0, q: 0, d: 0, available: 2, reorder_point: 2 });
    const before = await writtenState();
    const repeated = await dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, carrier);
    assert.equal(repeated.shipmentCode, result.shipmentCode);
    assert.equal(repeated.alreadyDispatched, true);
    assert.deepEqual(await writtenState(), before);
    console.log(`PASS trace từng dòng: ${order.orderCode} / ${result.shipmentCode}, 3 ID có đủ dòng xuất, H−1 và R−1; gửi lại không đổi.`);
  }

  // 7. Các số lớn đi qua cả ba lệnh nghiệp vụ; tra lại liên kết cũ sau khi cấp số mới.
  {
    const unit = await getUnitBySku('M4-NUOC');
    const tracked = [];
    for (const suffix of [1000, 9999, 10000, 10001]) {
      if (suffix <= 9999) {
        for (const seq of ['sales_order_code_seq', 'invoice_code_seq', 'shipment_code_seq']) {
          await poolA.query('SELECT setval($1::regclass, $2, false)', [seq, suffix]);
        }
      }
      const order = await createDraftOrder(poolA, 'SALES', draft(customerId, [{ productUnitId: unit.id, inputQty: 1 }]));
      const invoice = await confirmSalesOrder(poolA, 'SALES', order.orderId);
      assert.equal(invoice.ok, true);
      await startPackingOrder(poolA, 'WAREHOUSE', order.orderId);
      const shipment = await dispatchSalesOrder(poolA, 'WAREHOUSE', order.orderId, { carrierMethod: 'Xe tải kiểm mã' });
      const codes = { so: `SO-${suffix}`, inv: `INV-${suffix}`, shp: `SHP-${suffix}` };
      assert.deepEqual({ so: order.orderCode, inv: invoice.invoiceCode, shp: shipment.shipmentCode }, codes);
      tracked.push(codes);
    }
    for (const codes of tracked) {
      const { rows } = await poolA.query(`SELECT o.order_code AS so, i.invoice_code AS inv, s.shipment_code AS shp
        FROM sales_orders o JOIN invoices i ON i.sales_order_id = o.id
        JOIN shipments s ON s.sales_order_id = o.id WHERE o.order_code = $1`, [codes.so]);
      assert.deepEqual(rows, [codes]);
    }
    console.log(`PASS sequence SO/INV/SHP: ${tracked.map(({ so, inv, shp }) => `${so}/${inv}/${shp}`).join(', ')}`);
  }

  // 8. Đối chiếu chênh lệch sổ kho bằng 0 trên tất cả SKU.
  await assertJournalMatches(poolA);
} finally {
  await poolA.end();
  await poolB.end();
}
