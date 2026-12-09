import assert from 'node:assert/strict';
import pg from 'pg';
import { connectTestDb, testDbTarget, verifyTestDb } from '../scripts/test-db-target.mjs';
import { buildInventoryLedgerCsv } from '../lib/reporting/csv.ts';
import { resolveGrain, resolveReportPeriod } from '../lib/reporting/period.ts';
import {
  getExecutiveReport,
  getInventoryLedgerReport,
  getManagerOverview,
  getReportDrilldown,
  getSalesOverview,
  getWarehouseOverview,
  listSalesOrderQueuePage,
} from '../lib/reporting/queries.ts';
import { assertJournalMatches } from './test-ledger.mjs';
import { seedDemo12Weeks } from '../db/seed-demo-12w.mjs';

const target = testDbTarget();
const client = await connectTestDb();
await client.end();

const pool = new pg.Pool({
  connectionString: target.connectionString,
  onConnect: c => verifyTestDb(c, target),
  max: 4,
});

try {
  // 1. Period validation & VN timezone checks
  {
    const badRange = resolveReportPeriod({ preset: 'custom', from: '2026-11-10', to: '2026-11-01' }, new Date('2026-12-09T10:00:00+07:00'));
    assert.equal(badRange.ok, false);

    const badFuture = resolveReportPeriod({ preset: 'custom', from: '2026-12-01', to: '2026-12-10' }, new Date('2026-12-09T10:00:00+07:00'));
    assert.equal(badFuture.ok, false);

    const badLeap = resolveReportPeriod({ preset: 'custom', from: '2026-02-30', to: '2026-03-01' }, new Date('2026-12-09T10:00:00+07:00'));
    assert.equal(badLeap.ok, false);

    const tooLong = resolveReportPeriod({ preset: 'custom', from: '2025-01-01', to: '2026-12-09' }, new Date('2026-12-09T10:00:00+07:00'));
    assert.equal(tooLong.ok, false);
  }

  // 2. Hand-calculated November 2026 check (2026-11-01 .. 2026-11-30)
  const novRes = resolveReportPeriod(
    { preset: 'custom', from: '2026-11-01', to: '2026-11-30' },
    new Date('2026-12-09T10:00:00+07:00'),
  );
  assert.equal(novRes.ok, true);
  const novPeriod = novRes.period;

  const novExecBottle = await getExecutiveReport(pool, {
    period: novPeriod,
    grain: 'week',
    flowUnit: 'BOTTLE',
  });

  // KPIs in November:
  // SOs: TST-A (1 WHOLESALE) + SO-NOV-EARLY (1 WHOLESALE) + SO-NOV-VOID (1 WHOLESALE) + SO-NOV-CROSS-VOID (1 ECOMMERCE) = 4 (3 WHOLESALE, 1 ECOMMERCE)
  assert.equal(novExecBottle.kpis.soTotal, 4);
  assert.equal(novExecBottle.kpis.soWholesale, 3);
  assert.equal(novExecBottle.kpis.soEcommerce, 1);
  // Valid invoices at Nov 30 23:59:59.999+07: 400k (TST-A) + 100k (SO-NOV-EARLY) + 500k (SO-NOV-CROSS-VOID voided Dec 1) = 1.000.000đ
  assert.equal(Number(novExecBottle.kpis.invoiceValueVnd), 1000000);
  assert.equal(novExecBottle.kpis.invoiceCount, 3);
  assert.equal(novExecBottle.kpis.invoiceVoidedInPeriodCount, 1);
  // GRs: 2 (TST-A) + 1 (TST-B) = 3; SHPs: 1 (TST-A)
  assert.equal(novExecBottle.kpis.grCount, 3);
  assert.equal(novExecBottle.kpis.shpCount, 1);
  assert.equal(novExecBottle.channelMix.wholesaleSharePct, 50);
  assert.equal(novExecBottle.channelMix.ecommerceSharePct, 50);

  // Flow for BOTTLE in Nov: inbound = 6 (TST-A) + 1 (return restock TST-A) = 7; outbound = 4 (ship TST-A) + 2 (write-off TST-A) = 6 (does NOT mix TST-B PACK!)
  const bottleInSum = novExecBottle.flowTrend.reduce((s, p) => s + p.inboundTotal, 0);
  const bottleOutSum = novExecBottle.flowTrend.reduce((s, p) => s + p.outboundTotal, 0);
  assert.equal(bottleInSum, 7);
  assert.equal(bottleOutSum, 6);

  // Drilldown for Nov invoices matches KPI total
  const novInvDrill = await getReportDrilldown(pool, { metric: 'invoice', period: novPeriod, page: 1, pageSize: 20 });
  assert.equal(novInvDrill.total, 3);
  assert.equal(Number(novInvDrill.totalAmountVnd), 1000000);

  // 3. Hand-calculated NXT (Inventory Ledger) for Nov 2026
  const novLedger = await getInventoryLedgerReport(pool, { period: novPeriod, paginate: false });
  const bySku = new Map(novLedger.rows.map(r => [r.sku, r]));
  assert.deepEqual(
    {
      opening_h: bySku.get('TST-A').opening_h,
      stock_in: bySku.get('TST-A').stock_in,
      return_restock: bySku.get('TST-A').return_restock,
      ship_out: bySku.get('TST-A').ship_out,
      write_off: bySku.get('TST-A').write_off,
      closing_h: bySku.get('TST-A').closing_h,
    },
    { opening_h: 10, stock_in: 6, return_restock: 1, ship_out: 4, write_off: 2, closing_h: 11 },
  );
  assert.equal(bySku.get('TST-B').opening_h, 3);
  assert.equal(bySku.get('TST-B').stock_in, 3);
  assert.equal(bySku.get('TST-B').closing_h, 6);
  // Stationary inactive SKU must remain visible with 8 -> 8
  assert.equal(bySku.get('TST-STILL').opening_h, 8);
  assert.equal(bySku.get('TST-STILL').closing_h, 8);
  assert.equal(bySku.get('TST-STILL').is_active, false);
  // Zero row hidden by default, shown when showZero=true
  assert.equal(bySku.has('TST-ZERO'), false);
  assert.equal(novLedger.totals, null, 'Mixed units (BOTTLE + PACK) must not sum totals');

  const novLedgerShowZero = await getInventoryLedgerReport(pool, { period: novPeriod, showZero: true, paginate: false });
  assert.equal(novLedgerShowZero.rows.some(r => r.sku === 'TST-ZERO'), true);

  // 4. CSV export checks (BOM, formula protection, quoting, all pages)
  const csv = buildInventoryLedgerCsv(novPeriod, novLedger.rows);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes('"Nước test A, có dấu phẩy"'), 'CSV must quote names with commas');
  assert.ok(csv.includes('"\'=SUM(A1), ""Báo cáo""\nDòng 2"'), 'CSV must neutralize leading = formula and escape quotes/newlines');
  assert.ok(csv.includes('2026-11-01,2026-11-30,TST-A,"Nước test A, có dấu phẩy",Đang bán,chai,10,6,1,4,2,11'));

  // 5. VN Timezone boundaries: Oct (must exclude Nov 1 00:30+07), Dec 1 (must include Dec 1 00:00+07, exclude Nov 30 cross-void), cross-month week
  const octPeriod = resolveReportPeriod({ preset: 'custom', from: '2026-10-01', to: '2026-10-31' }, new Date('2026-12-09T10:00:00+07:00')).period;
  const octExec = await getExecutiveReport(pool, { period: octPeriod, grain: 'month' });
  assert.equal(octExec.kpis.soTotal, 0, '2026-11-01 00:30+07 must NOT fall into October');

  const dec1Period = resolveReportPeriod({ preset: 'custom', from: '2026-12-01', to: '2026-12-01' }, new Date('2026-12-09T10:00:00+07:00')).period;
  const dec1Exec = await getExecutiveReport(pool, { period: dec1Period, grain: 'day' });
  assert.equal(dec1Exec.kpis.soTotal, 1);
  assert.equal(Number(dec1Exec.kpis.invoiceValueVnd), 150000);

  const crossWeekPeriod = resolveReportPeriod({ preset: 'custom', from: '2026-11-30', to: '2026-12-01' }, new Date('2026-12-09T10:00:00+07:00')).period;
  const crossWeekExec = await getExecutiveReport(pool, { period: crossWeekPeriod, grain: resolveGrain('week', 2) });
  assert.equal(crossWeekExec.orderTrend.length, 1);
  assert.equal(crossWeekExec.orderTrend[0].total, 2, 'Cross-month week 30/11–01/12 combines both orders');

  // 6. Empty period (Sep 2026): KPIs 0, channel percentages null, currentQueue unchanged!
  const sepPeriod = resolveReportPeriod({ preset: 'custom', from: '2026-09-01', to: '2026-09-30' }, new Date('2026-12-09T10:00:00+07:00')).period;
  const sepExec = await getExecutiveReport(pool, { period: sepPeriod, grain: 'week' });
  assert.equal(sepExec.kpis.soTotal, 0);
  assert.equal(Number(sepExec.kpis.invoiceValueVnd), 0);
  assert.equal(sepExec.channelMix.wholesaleSharePct, null);
  assert.equal(sepExec.channelMix.ecommerceSharePct, null);
  assert.deepEqual(sepExec.currentQueue, novExecBottle.currentQueue, 'Hiện tại queues must NOT change when period changes');

  // 7. Role Overviews: 31 ready drafts, multi-line same-SKU draft shortage, 1 blocked SO with 2 lines, today=3
  const salesOv = await getSalesOverview(pool);
  assert.equal(salesOv.readyDraftCount, 31, 'Ready draft count must be 31 (not capped at 30)');
  assert.equal(salesOv.shortageDraftOrderCount, 1, 'Multi-line same-SKU draft (3+3 > 5) must be counted as shortage draft');
  assert.equal(salesOv.blockedOrderCount, 1, '1 blocked SO with 2 short lines must count as 1');
  assert.equal(salesOv.todayOrderTotal, 3);
  assert.equal(salesOv.todayWholesaleCount, 2);
  assert.equal(salesOv.todayEcommerceCount, 1);

  const readyPage2 = await listSalesOrderQueuePage(pool, { queue: 'ready-drafts', role: 'SALES', page: 2, pageSize: 20 });
  assert.equal(readyPage2.total, 31);
  assert.equal(readyPage2.rows.length, 11);

  const whOv = await getWarehouseOverview(pool);
  assert.equal(whOv.toPackCount, 4);
  assert.equal(whOv.readyDispatchCount, 1);
  assert.equal(whOv.blockedOrderCount, 1);
  assert.equal(whOv.poReceivingCount, 1);

  const mgrOv = await getManagerOverview(pool);
  assert.equal(mgrOv.pendingPoCount, 1);
  assert.equal(mgrOv.pendingDamageCount, 2);
  assert.equal(mgrOv.pendingReturnWriteOffCount, 1);
  assert.equal(mgrOv.blockedOrderCount, 1);
  assert.equal(mgrOv.mismatchSkuCount, 0);
  await assertJournalMatches(pool);

  // 8. Verify R-only mismatch detection (even when H matches journal!)
  const { rows: [tstReady] } = await pool.query("SELECT id, reserved_qty FROM products p JOIN inventory_balances b ON b.product_id = p.id WHERE p.sku = 'TST-READY'");
  await pool.query('UPDATE inventory_balances SET reserved_qty = reserved_qty + 1 WHERE product_id = $1', [tstReady.id]);
  try {
    const mgrWithMismatch = await getManagerOverview(pool);
    assert.equal(mgrWithMismatch.mismatchSkuCount, 1);
    assert.equal(mgrWithMismatch.mismatchSkus[0].sku, 'TST-READY');
    assert.equal(mgrWithMismatch.mismatchSkus[0].diff_h, 0);
    assert.equal(mgrWithMismatch.mismatchSkus[0].diff_r, 1);
  } finally {
    await pool.query('UPDATE inventory_balances SET reserved_qty = $2 WHERE product_id = $1', [tstReady.id, tstReady.reserved_qty]);
  }

  // 9. Verify 12-week simulated demo generator on this isolated cluster or if OMS_TEST_DEMO12W_URL provided
  if (process.env.OMS_TEST_DEMO12W_URL) {
    const expected = { ...target.expected, database: target.expected.database.replace(/_[a-z0-9]+$/, '_demo12w') };
    const demoTarget = testDbTarget({ OMS_TEST_DB_IDENTITY: JSON.stringify(expected), DATABASE_URL: process.env.OMS_TEST_DEMO12W_URL });
    const demoPool = new pg.Pool({ connectionString: demoTarget.connectionString, onConnect: c => verifyTestDb(c, demoTarget), max: 4 });
    try {
      const info = await seedDemo12Weeks(demoPool, { seed: 20261209, refDate: '2026-12-09' });
      assert.equal(info.refDate, '2026-12-09');
      await assertJournalMatches(demoPool);

      // Verify exact 12 SKUs from page 5 of SDL_InternSWE_2026.pdf
      const { rows: demoProducts } = await demoPool.query(`
        SELECT p.sku, p.brand, p.base_unit, p.is_active,
          MAX(pu.base_qty_per_unit)::int AS max_factor
        FROM products p
        JOIN product_units pu ON pu.product_id = p.id
        GROUP BY p.id, p.sku, p.brand, p.base_unit, p.is_active
        ORDER BY p.sku
      `);
      assert.equal(demoProducts.length, 12, 'Bộ demo 12 tuần phải có đúng 12 SKU từ PDF');
      const expectedCatalog = new Map([
        ['LNS217', { brand: 'COLOR MAN', base_unit: 'UNIT', max_factor: 24, is_active: true }],
        ['LNS233', { brand: 'HILLWAY', base_unit: 'UNIT', max_factor: 48, is_active: true }],
        ['LNS_F2003', { brand: 'HOANG LINH BIOTECH', base_unit: 'UNIT', max_factor: 35, is_active: true }],
        ['LNS_F2014', { brand: 'JAYON TREE', base_unit: 'UNIT', max_factor: 10, is_active: true }],
        ['LNS_F2015', { brand: 'JAYON TREE', base_unit: 'UNIT', max_factor: 10, is_active: false }],
        ['LNS269', { brand: 'JAYON TREE', base_unit: 'UNIT', max_factor: 30, is_active: true }],
        ['LNS259', { brand: 'MEIZAN', base_unit: 'PACK', max_factor: 12, is_active: true }],
        ['LNS260', { brand: 'MEIZAN', base_unit: 'PACK', max_factor: 24, is_active: true }],
        ['LNS264', { brand: 'MEIZAN', base_unit: 'PACK', max_factor: 12, is_active: true }],
        ['LNS274', { brand: 'MEIZAN', base_unit: 'PACK', max_factor: 10, is_active: true }],
        ['LNS246', { brand: 'NAM DUONG', base_unit: 'BOTTLE', max_factor: 12, is_active: true }],
        ['LNS247', { brand: 'NAM DUONG', base_unit: 'BOTTLE', max_factor: 12, is_active: true }],
      ]);
      for (const row of demoProducts) {
        const exp = expectedCatalog.get(row.sku);
        assert.ok(exp, `Không mong đợi SKU ngoài catalogue: ${row.sku}`);
        assert.deepEqual(
          { brand: row.brand, base_unit: row.base_unit, max_factor: row.max_factor, is_active: row.is_active },
          exp,
          `Sai thông tin catalogue cho ${row.sku}`,
        );
      }

      // Verify receive-by-carton (Thùng) -> sell-by-pack (Gói) flow on LNS259 & LNS260
      const { rows: [cartonGrCheck] } = await demoPool.query(`
        SELECT
          COUNT(*) FILTER (WHERE p.sku = 'LNS259' AND gri.base_qty_per_unit_snapshot = 12 AND gri.received_base_qty = gri.input_qty * 12)::int AS lns259_carton_gr,
          COUNT(*) FILTER (WHERE p.sku = 'LNS260' AND gri.base_qty_per_unit_snapshot = 24 AND gri.received_base_qty = gri.input_qty * 24)::int AS lns260_carton_gr
        FROM goods_receipt_items gri
        JOIN product_units pu ON pu.id = gri.received_unit_id
        JOIN products p ON p.id = pu.product_id
      `);
      assert.ok(cartonGrCheck.lns259_carton_gr >= 5, 'LNS259 phải có các phiếu nhập bằng Thùng 12 gói');
      assert.ok(cartonGrCheck.lns260_carton_gr >= 2, 'LNS260 phải có các phiếu nhập bằng Thùng 24 gói');

      const { rows: [packSoCheck] } = await demoPool.query(`
        SELECT
          COUNT(*) FILTER (WHERE p.sku = 'LNS259' AND soi.base_qty_per_unit_snapshot = 1 AND soi.base_qty = soi.input_qty)::int AS lns259_pack_so,
          COUNT(*) FILTER (WHERE p.sku = 'LNS260' AND soi.base_qty_per_unit_snapshot = 1 AND soi.base_qty = soi.input_qty)::int AS lns260_pack_so
        FROM sales_order_items soi
        JOIN product_units pu ON pu.id = soi.product_unit_id
        JOIN products p ON p.id = pu.product_id
      `);
      assert.ok(packSoCheck.lns259_pack_so >= 6, 'LNS259 phải có nhiều đơn bán bằng Gói');
      assert.ok(packSoCheck.lns260_pack_so >= 3, 'LNS260 phải có các đơn bán bằng Gói');

      const refNow = new Date('2026-12-09T23:59:00+07:00');
      const p12 = resolveReportPeriod({ preset: 'last_12w' }, refNow);
      assert.equal(p12.ok, true);
      const exec12 = await getExecutiveReport(demoPool, { period: p12.period, grain: 'week', referenceNow: refNow });
      assert.equal(exec12.orderTrend.length, 12);
      assert.equal(exec12.orderTrend[3].total, 0, 'Week 4 must be an empty/zero week');
      assert.ok(exec12.kpis.soWholesale > 0 && exec12.kpis.soEcommerce > 0);

      const ledger12 = await getInventoryLedgerReport(demoPool, { period: p12.period, paginate: false, referenceNow: refNow });
      const demoBySku = new Map(ledger12.rows.map(r => [r.sku, r]));
      assert.deepEqual(
        {
          opening_h: demoBySku.get('LNS259').opening_h,
          stock_in: demoBySku.get('LNS259').stock_in,
          return_restock: demoBySku.get('LNS259').return_restock,
          ship_out: demoBySku.get('LNS259').ship_out,
          write_off: demoBySku.get('LNS259').write_off,
          closing_h: demoBySku.get('LNS259').closing_h,
        },
        { opening_h: 24, stock_in: 108, return_restock: 2, ship_out: 59, write_off: 2, closing_h: 73 },
      );
      assert.deepEqual(
        {
          opening_h: demoBySku.get('LNS246').opening_h,
          stock_in: demoBySku.get('LNS246').stock_in,
          return_restock: demoBySku.get('LNS246').return_restock,
          ship_out: demoBySku.get('LNS246').ship_out,
          write_off: demoBySku.get('LNS246').write_off,
          closing_h: demoBySku.get('LNS246').closing_h,
        },
        { opening_h: 48, stock_in: 60, return_restock: 2, ship_out: 44, write_off: 4, closing_h: 62 },
      );
      assert.equal(demoBySku.get('LNS_F2014').opening_h, 10);
      assert.equal(demoBySku.get('LNS_F2014').closing_h, 10);
      assert.equal(demoBySku.get('LNS_F2015').opening_h, 20);
      assert.equal(demoBySku.get('LNS_F2015').closing_h, 14);
      assert.equal(demoBySku.get('LNS_F2015').is_active, false);

      const sOv = await getSalesOverview(demoPool, { referenceNow: refNow });
      const wOv = await getWarehouseOverview(demoPool);
      const mOv = await getManagerOverview(demoPool);
      assert.ok(sOv.readyDraftCount > 0 && sOv.shortageDraftOrderCount > 0 && sOv.todayOrderTotal === 3);
      assert.ok(wOv.toPackCount > 0 && wOv.readyDispatchCount > 0 && wOv.blockedOrderCount > 0 && wOv.poReceivingCount > 0);
      assert.ok(mOv.pendingPoCount > 0 && mOv.pendingDamageCount > 0 && mOv.pendingReturnWriteOffCount > 0 && mOv.mismatchSkuCount === 0);
      console.log('PASS Demo 12W (12 catalog SKUs + carton->pack flow) verification on isolated DB.');
    } finally {
      await demoPool.end();
    }
  }

  console.log(JSON.stringify({
    status: 'PASS test-reports-db',
    tstA_nov: {
      opening_h: bySku.get('TST-A').opening_h,
      stock_in: bySku.get('TST-A').stock_in,
      return_restock: bySku.get('TST-A').return_restock,
      ship_out: bySku.get('TST-A').ship_out,
      write_off: bySku.get('TST-A').write_off,
      closing_h: bySku.get('TST-A').closing_h,
    },
    novInvoiceVnd: novExecBottle.kpis.invoiceValueVnd,
    salesReadyDrafts: salesOv.readyDraftCount,
    blockedOrders: salesOv.blockedOrderCount,
  }));
} finally {
  await pool.end();
}
