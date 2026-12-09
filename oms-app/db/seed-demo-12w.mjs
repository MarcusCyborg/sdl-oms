import pg from 'pg';
import { checkedDemoUrl, demoDbName } from '../scripts/demo-12w-target.mjs';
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
  replenishOrderReservations,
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
import { addDays, lastDayOfMonth, mondayOfWeek, parseCalendarDate } from '../lib/reporting/period.ts';
import { assertJournalMatches } from '../scripts/test-ledger.mjs';

export const DEMO_12W_VERSION = 'demo-12w-catalog12-v2';

/**
 * Catalogue trang 5 SDL_InternSWE_2026.pdf niêm yết giá thùng bằng USD.
 * Bộ demo 12 tuần quy đổi sang VND giả lập theo tỷ giá cố định 1 USD = 25.000 VND
 * để khớp định dạng tiền tệ VND của SDL-OMS và giữ chính xác: đơn giá lẻ × quy cách thùng = giá thùng.
 */
export const SIMULATED_VND_PER_USD = 25000;

function usdToSimulatedVnd(usd) {
  return Math.round(usd * SIMULATED_VND_PER_USD);
}

function createRng(seedInput) {
  let state = seedInput >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function vnIso(dateStr, timeStr = '10:00:00') {
  return new Date(`${dateStr}T${timeStr}+07:00`);
}

function prevMonthLastDay(refDate) {
  const [year, month] = refDate.split('-').map(Number);
  const py = month === 1 ? year - 1 : year;
  const pm = month === 1 ? 12 : month - 1;
  return lastDayOfMonth(py, pm);
}

function firstDayOfMonth(dateStr) {
  return `${dateStr.slice(0, 7)}-01`;
}

async function stampOrderCreated(pool, orderId, ts) {
  await pool.query('UPDATE sales_orders SET created_at = $2 WHERE id = $1', [orderId, ts]);
}

async function stampOrderConfirmed(pool, orderId, ts) {
  await pool.query('UPDATE sales_orders SET confirmed_at = $2 WHERE id = $1', [orderId, ts]);
  await pool.query('UPDATE invoices SET issued_at = $2 WHERE sales_order_id = $1', [orderId, ts]);
  await pool.query(
    `UPDATE stock_movements
     SET created_at = $2
     WHERE ref_type = 'SALES_ORDER' AND ref_id = $1 AND movement_type = 'RESERVE'`,
    [orderId, ts],
  );
}

async function stampOrderCancelled(pool, orderId, ts) {
  await pool.query(
    "UPDATE invoices SET voided_at = $2 WHERE sales_order_id = $1 AND status = 'VOID'",
    [orderId, ts],
  );
  await pool.query(
    `UPDATE stock_movements
     SET created_at = $2
     WHERE ref_type = 'SALES_ORDER' AND ref_id = $1 AND movement_type = 'RELEASE'`,
    [orderId, ts],
  );
}

async function stampShipment(pool, orderId, shipmentCode, ts) {
  const { rows: [shp] } = await pool.query(
    'UPDATE shipments SET dispatched_at = $2 WHERE shipment_code = $1 RETURNING id',
    [shipmentCode, ts],
  );
  await pool.query(
    "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'SHIPMENT' AND ref_id = $1",
    [shp.id, ts],
  );
  await pool.query(
    'UPDATE inventory_balances SET updated_at = $2 WHERE product_id IN (SELECT product_id FROM stock_movements WHERE ref_id = $1)',
    [shp.id, ts],
  );
  void orderId;
}

async function stampPoLifecycle(pool, poId, { createdAt, approvedAt, sentAt, closedAt }) {
  await pool.query(
    `UPDATE purchase_orders
     SET created_at = COALESCE($2, created_at),
         approved_at = COALESCE($3, approved_at),
         sent_at = COALESCE($4, sent_at),
         closed_at = COALESCE($5, closed_at)
     WHERE id = $1`,
    [poId, createdAt ?? null, approvedAt ?? null, sentAt ?? null, closedAt ?? null],
  );
}

async function stampReceipt(pool, receiptId, ts) {
  await pool.query('UPDATE goods_receipts SET received_at = $2 WHERE id = $1', [receiptId, ts]);
  await pool.query(
    "UPDATE stock_movements SET created_at = $2 WHERE ref_type = 'GOODS_RECEIPT' AND ref_id = $1",
    [receiptId, ts],
  );
}

async function stampReturnCreated(pool, returnId, ts) {
  await pool.query('UPDATE sales_returns SET created_at = $2 WHERE id = $1', [returnId, ts]);
  await pool.query(
    `UPDATE stock_movements
     SET created_at = $2
     WHERE ref_type = 'SALES_RETURN' AND ref_id = $1 AND movement_type IN ('RETURN_RESTOCK', 'RETURN_DAMAGED')`,
    [returnId, ts],
  );
}

async function stampReturnWriteOff(pool, returnId, ts) {
  await pool.query('UPDATE sales_returns SET damaged_written_off_at = $2 WHERE id = $1', [returnId, ts]);
  await pool.query(
    `UPDATE stock_movements
     SET created_at = $2
     WHERE ref_type = 'SALES_RETURN' AND ref_id = $1 AND movement_type = 'WRITE_OFF'`,
    [returnId, ts],
  );
}

async function stampDamageCreated(pool, damageId, ts) {
  await pool.query('UPDATE damage_records SET created_at = $2 WHERE id = $1', [damageId, ts]);
  await pool.query(
    `UPDATE stock_movements
     SET created_at = $2
     WHERE ref_type = 'DAMAGE_RECORD' AND ref_id = $1 AND movement_type IN ('QUARANTINE', 'RELEASE')`,
    [damageId, ts],
  );
}

async function stampDamageResolved(pool, damageId, ts) {
  await pool.query('UPDATE damage_records SET resolved_at = $2 WHERE id = $1', [damageId, ts]);
  await pool.query(
    `UPDATE stock_movements
     SET created_at = $2
     WHERE ref_type = 'DAMAGE_RECORD' AND ref_id = $1 AND movement_type = 'WRITE_OFF'`,
    [damageId, ts],
  );
}

export async function seedDemo12Weeks(pool, options = {}) {
  const seed = Number.isFinite(Number(options.seed)) ? Number(options.seed) : 20261209;
  const refDate = parseCalendarDate(options.refDate) ?? '2026-12-09';
  const rng = createRng(seed);

  const { rows: [dbRow] } = await pool.query('SELECT current_database() AS db');
  if (dbRow.db !== demoDbName() && !/^oms_test_[a-f0-9]{12}_demo12w$/.test(dbRow.db)) {
    throw new Error('Từ chối seed dữ liệu mô phỏng 12 tuần lên DB ngoài bộ demo hoặc bộ kiểm thử riêng.');
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_seed_versions (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query('ALTER TABLE demo_seed_versions ADD COLUMN IF NOT EXISTS scenario_seed bigint');
  const existing = await pool.query('SELECT scenario_seed FROM demo_seed_versions WHERE version = $1', [DEMO_12W_VERSION]);
  if (existing.rowCount) {
    const { rows: [anchor] } = await pool.query(
      "SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day FROM sales_orders WHERE external_order_ref = 'SP-TODAY-01'",
    );
    if (anchor?.day !== refDate || Number(existing.rows[0].scenario_seed ?? 20261209) !== seed) {
      throw new Error('DB demo hiện có dùng ngày hoặc seed khác. Dùng npm run demo:12w:reset nếu muốn thay dữ liệu.');
    }
    console.log(`${DEMO_12W_VERSION} đã được áp dụng trên ${dbRow.db}.`);
    return { alreadySeeded: true, db: dbRow.db, seed, refDate };
  }
  const olderVersion = await pool.query('SELECT version FROM demo_seed_versions WHERE version <> $1 LIMIT 1', [DEMO_12W_VERSION]);
  if (olderVersion.rowCount) {
    throw new Error(
      `DB ${dbRow.db} đang chứa phiên bản seed cũ (${olderVersion.rows[0].version}). Hãy chạy lại với --reset (npm run demo:12w:reset) để tránh trộn dữ liệu cũ.`,
    );
  }

  const { rows: [state] } = await pool.query('SELECT EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM products) AS populated');
  if (state.populated) throw new Error('DB demo đã có dữ liệu nhưng chưa seed hoàn tất. Kiểm tra DB trước khi dùng npm run demo:12w:reset.');

  // Master data
  const { rows: userRows } = await pool.query(
    `INSERT INTO users (full_name, email, role) VALUES
      ('Nguyễn Minh Quản Lý', 'manager.demo@oms.example', 'MANAGER'),
      ('Trần Lan Sales', 'sales.demo@oms.example', 'SALES'),
      ('Lê Hùng Kho', 'warehouse.demo@oms.example', 'WAREHOUSE')
     ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
     RETURNING id, role`,
  );
  void userRows;

  const { rows: customerRows } = await pool.query(
    `INSERT INTO customers (name, phone, default_ship_to, default_bill_to) VALUES
      ('Đại lý Sỉ Thực phẩm LNS Miền Trung', '0901000001', '12 Trần Hưng Đạo, Đồng Hới, Quảng Bình', '12 Trần Hưng Đạo, Đồng Hới, Quảng Bình'),
      ('Nhà phân phối Sỉ LNS Sài Gòn', '0901000002', '88 Nguyễn Văn Linh, Quận 7, TP.HCM', '88 Nguyễn Văn Linh, Quận 7, TP.HCM'),
      ('Khách sàn Shopee LNS', '0902000001', 'Kho giao vận Quận 7, TP.HCM', 'Sàn TMĐT Shopee · LNS Official'),
      ('Khách sàn TikTok Shop LNS', '0902000002', 'Kho giao vận Cầu Giấy, Hà Nội', 'Sàn TMĐT TikTok Shop · LNS Official')
     RETURNING id, name, default_ship_to, default_bill_to`,
  );
  const [custWholesale1, custWholesale2, custEcom1, custEcom2] = customerRows;

  const { rows: supplierRows } = await pool.query(
    `INSERT INTO suppliers (name, contact_info) VALUES
      ('Công ty Phân phối Thực phẩm Meizan & Nam Dương', 'ncc.meizan-namduong@demo.example'),
      ('Nhà phân phối Đồ uống Color Man & Hillway', 'ncc.colorman-hillway@demo.example'),
      ('Công ty Nhập khẩu Jayon Tree & Hoàng Linh Biotech', 'ncc.jayontree-hoanglinh@demo.example')
     RETURNING id, name`,
  );
  const [supMeizanNamDuong, supColorManHillway, supJayonHoangLinh] = supplierRows;

  // Đúng 12 SKU từ catalogue trang 5 SDL_InternSWE_2026.pdf.
  // Giá VND là giá giả lập quy đổi từ giá USD/thùng trên PDF (1 USD = 25.000 VND).
  const skuDefs = [
    {
      sku: 'LNS217',
      brand: 'COLOR MAN',
      name: 'Nước mát Sài Gòn 320ml',
      baseUnit: 'UNIT',
      reorderPoint: 24,
      supplierId: supColorManHillway.id,
      openingCartons: 3, // 72 lon
      units: [
        { unitName: 'Lon 320ml', factor: 1, price: usdToSimulatedVnd(1.0) },
        { unitName: 'Lốc 6 lon', factor: 6, price: usdToSimulatedVnd(6.0) },
        { unitName: 'Thùng 24 lon', factor: 24, price: usdToSimulatedVnd(24.0) },
      ],
    },
    {
      sku: 'LNS233',
      brand: 'HILLWAY',
      name: 'Trà sữa trân châu tươi Hillway 70g',
      baseUnit: 'UNIT',
      reorderPoint: 24,
      supplierId: supColorManHillway.id,
      openingCartons: 2, // 96 ly
      units: [
        { unitName: 'Ly 70g', factor: 1, price: usdToSimulatedVnd(1.69) },
        { unitName: 'Thùng 48 ly', factor: 48, price: usdToSimulatedVnd(81.12) },
      ],
    },
    {
      sku: 'LNS_F2003',
      brand: 'HOANG LINH BIOTECH',
      name: 'Trà cốm gừng đông trùng hạ thảo (20 stick)',
      baseUnit: 'UNIT',
      reorderPoint: 15,
      supplierId: supJayonHoangLinh.id,
      openingCartons: 2, // 70 hộp
      units: [
        { unitName: 'Hộp 20 stick', factor: 1, price: usdToSimulatedVnd(5.69) },
        { unitName: 'Thùng 35 hộp', factor: 35, price: usdToSimulatedVnd(199.15) },
      ],
    },
    {
      sku: 'LNS_F2014',
      brand: 'JAYON TREE',
      name: 'Hồng sâm linh chi táo đỏ Hàn Quốc 5 Mini Box (30 sticks)',
      baseUnit: 'UNIT',
      reorderPoint: 5,
      supplierId: supJayonHoangLinh.id,
      openingCartons: 1, // 10 hộp (tồn đứng yên)
      units: [
        { unitName: 'Hộp 30 stick', factor: 1, price: usdToSimulatedVnd(25.29) },
        { unitName: 'Thùng 10 hộp', factor: 10, price: usdToSimulatedVnd(252.9) },
      ],
    },
    {
      sku: 'LNS_F2015',
      brand: 'JAYON TREE',
      name: 'Hồng sâm linh chi táo đỏ Hàn Quốc 2 Mini Box (12 sticks)',
      baseUnit: 'UNIT',
      reorderPoint: 5,
      supplierId: supJayonHoangLinh.id,
      openingCartons: 2, // 20 hộp (ngừng bán sau W1, còn H=14)
      units: [
        { unitName: 'Hộp 12 stick', factor: 1, price: usdToSimulatedVnd(11.69) },
        { unitName: 'Thùng 10 hộp', factor: 10, price: usdToSimulatedVnd(116.9) },
      ],
    },
    {
      sku: 'LNS269',
      brand: 'JAYON TREE',
      name: 'Thạch collagen táo đỏ (15 gói)',
      baseUnit: 'UNIT',
      reorderPoint: 12,
      supplierId: supJayonHoangLinh.id,
      openingCartons: 1, // 30 hộp
      units: [
        { unitName: 'Hộp 15 stick', factor: 1, price: usdToSimulatedVnd(9.49) },
        { unitName: 'Thùng 30 hộp', factor: 30, price: usdToSimulatedVnd(284.7) },
      ],
    },
    {
      sku: 'LNS259',
      brand: 'MEIZAN',
      name: 'Nui thẳng cao cấp Meizan 400g',
      baseUnit: 'PACK',
      reorderPoint: 18,
      supplierId: supMeizanNamDuong.id,
      openingCartons: 2, // 24 gói (nhập Thùng 12 gói -> bán Gói)
      units: [
        { unitName: 'Gói', factor: 1, price: usdToSimulatedVnd(2.99) },
        { unitName: 'Thùng 12 gói', factor: 12, price: usdToSimulatedVnd(35.88) },
      ],
    },
    {
      sku: 'LNS260',
      brand: 'MEIZAN',
      name: 'Bún tươi Meizan 300g',
      baseUnit: 'PACK',
      reorderPoint: 24,
      supplierId: supMeizanNamDuong.id,
      openingCartons: 1, // 24 gói (nhập Thùng 24 gói -> bán Gói)
      units: [
        { unitName: 'Gói', factor: 1, price: usdToSimulatedVnd(2.19) },
        { unitName: 'Thùng 24 gói', factor: 24, price: usdToSimulatedVnd(52.56) },
      ],
    },
    {
      sku: 'LNS264',
      brand: 'MEIZAN',
      name: 'Mì trứng cao cấp sợi nhỏ Meizan 500g',
      baseUnit: 'PACK',
      reorderPoint: 15,
      supplierId: supMeizanNamDuong.id,
      openingCartons: 2, // 24 gói
      units: [
        { unitName: 'Gói', factor: 1, price: usdToSimulatedVnd(2.99) },
        { unitName: 'Thùng 12 gói', factor: 12, price: usdToSimulatedVnd(35.88) },
      ],
    },
    {
      sku: 'LNS274',
      brand: 'MEIZAN',
      name: 'Bột chiên giòn Meizan 1 kg',
      baseUnit: 'PACK',
      reorderPoint: 12,
      supplierId: supMeizanNamDuong.id,
      openingCartons: 3, // 30 gói
      units: [
        { unitName: 'Gói', factor: 1, price: usdToSimulatedVnd(3.69) },
        { unitName: 'Thùng 10 gói', factor: 10, price: usdToSimulatedVnd(36.9) },
      ],
    },
    {
      sku: 'LNS246',
      brand: 'NAM DUONG',
      name: 'Tương ớt Nam Dương Sriracha 830g (29.27 oz)',
      baseUnit: 'BOTTLE',
      reorderPoint: 18,
      supplierId: supMeizanNamDuong.id,
      openingCartons: 4, // 48 chai
      units: [
        { unitName: 'Chai', factor: 1, price: usdToSimulatedVnd(3.99) },
        { unitName: 'Thùng 12 chai', factor: 12, price: usdToSimulatedVnd(47.88) },
      ],
    },
    {
      sku: 'LNS247',
      brand: 'NAM DUONG',
      name: 'Tương ớt Nam Dương Sriracha 480g (16.93 oz)',
      baseUnit: 'BOTTLE',
      reorderPoint: 15,
      supplierId: supMeizanNamDuong.id,
      openingCartons: 3, // 36 chai
      units: [
        { unitName: 'Chai', factor: 1, price: usdToSimulatedVnd(2.49) },
        { unitName: 'Thùng 12 chai', factor: 12, price: usdToSimulatedVnd(29.88) },
      ],
    },
  ];

  const skuMap = new Map();
  for (const def of skuDefs) {
    const { rows: [product] } = await pool.query(
      `INSERT INTO products (sku, name, brand, base_unit, reorder_point, is_active)
       VALUES ($1, $2, $3, $4, $5, true)
       RETURNING id, sku, name, brand, base_unit`,
      [def.sku, def.name, def.brand, def.baseUnit, def.reorderPoint],
    );
    await pool.query('INSERT INTO inventory_balances (product_id) VALUES ($1)', [product.id]);
    const units = [];
    for (const u of def.units) {
      const { rows: [pu] } = await pool.query(
        `INSERT INTO product_units (product_id, unit_name, base_qty_per_unit, catalogue_price)
         VALUES ($1, $2, $3, $4)
         RETURNING id, unit_name, base_qty_per_unit, catalogue_price`,
        [product.id, u.unitName, u.factor, u.price],
      );
      units.push(pu);
    }
    const cartonUnit = units[units.length - 1];
    skuMap.set(def.sku, {
      ...product,
      baseUnitId: units[0].id,
      cartonUnitId: cartonUnit.id,
      cartonFactor: cartonUnit.base_qty_per_unit,
      units,
      supplierId: def.supplierId,
      openingCartons: def.openingCartons,
    });
  }

  // Timeline: 12 weeks ending in the week containing refDate
  const w12Monday = mondayOfWeek(refDate);
  const w1Monday = addDays(w12Monday, -77);
  const openingDate = addDays(w1Monday, -10);

  // Opening PO + GR theo từng nhà cung cấp (nhập theo Thùng cho toàn bộ 12 SKU trước W1)
  const openingGroups = [
    { supplierId: supColorManHillway.id, label: 'Đồ uống Color Man & Hillway' },
    { supplierId: supJayonHoangLinh.id, label: 'Thực phẩm sức khỏe Jayon Tree & Hoàng Linh' },
    { supplierId: supMeizanNamDuong.id, label: 'Thực phẩm & Gia vị Meizan & Nam Dương' },
  ];

  for (let idx = 0; idx < openingGroups.length; idx++) {
    const grp = openingGroups[idx];
    const groupDefs = skuDefs.filter(d => d.supplierId === grp.supplierId);
    const openPo = await createPurchaseOrder(pool, 'WAREHOUSE', {
      supplierId: grp.supplierId,
      reason: `Nhập tồn đầu kỳ theo thùng · ${grp.label}`,
      items: groupDefs.map(d => ({ productUnitId: skuMap.get(d.sku).cartonUnitId, inputQty: d.openingCartons })),
    });
    await submitPurchaseOrder(pool, 'WAREHOUSE', openPo.poId);
    await approvePurchaseOrder(pool, 'MANAGER', openPo.poId, 'Duyệt tồn đầu kỳ');
    await sendPurchaseOrder(pool, 'WAREHOUSE', openPo.poId);
    const { rows: poItems } = await pool.query(
      `SELECT poi.id, poi.product_unit_id, poi.input_qty
       FROM purchase_order_items poi
       WHERE poi.purchase_order_id = $1`,
      [openPo.poId],
    );
    const gr = await receiveGoodsReceipt(pool, 'WAREHOUSE', openPo.poId, {
      note: `Phiếu nhập tồn đầu kỳ theo thùng · ${grp.label}`,
      items: poItems.map(i => ({ poItemId: i.id, receivedUnitId: i.product_unit_id, inputQty: i.input_qty })),
    });
    const hourOffset = 8 + idx;
    await stampPoLifecycle(pool, openPo.poId, {
      createdAt: vnIso(openingDate, `${String(hourOffset).padStart(2, '0')}:15:00`),
      approvedAt: vnIso(openingDate, `${String(hourOffset).padStart(2, '0')}:45:00`),
      sentAt: vnIso(openingDate, `${String(hourOffset + 1).padStart(2, '0')}:00:00`),
      closedAt: vnIso(openingDate, `${String(13 + idx).padStart(2, '0')}:30:00`),
    });
    await stampReceipt(pool, gr.receiptId, vnIso(openingDate, `${String(13 + idx).padStart(2, '0')}:30:00`));
  }

  async function runCompletedOrder({ sku, qtyInput, unitIdx = 0, channel, extRef, customer, createdAt, confirmedAt, dispatchedAt }) {
    const info = skuMap.get(sku);
    const unit = info.units[unitIdx] ?? info.units[0];
    const order = await createDraftOrder(pool, 'SALES', {
      channel,
      externalOrderRef: extRef ?? null,
      customerId: customer.id,
      shipToAddress: customer.default_ship_to,
      billToAddress: customer.default_bill_to,
      items: [{ productUnitId: unit.id, inputQty: qtyInput }],
    });
    await stampOrderCreated(pool, order.orderId, createdAt);
    const conf = await confirmSalesOrder(pool, 'SALES', order.orderId);
    if (!conf.ok) {
      throw new Error(`Không đủ tồn mô phỏng cho ${sku} (${qtyInput} ${unit.unit_name}) tại ${createdAt.toISOString()}`);
    }
    await stampOrderConfirmed(pool, order.orderId, confirmedAt);
    await startPackingOrder(pool, 'WAREHOUSE', order.orderId);
    const shp = await dispatchSalesOrder(pool, 'WAREHOUSE', order.orderId, {
      carrierMethod: channel === 'WHOLESALE' ? 'Xe tải LNS Logistics' : (rng() < 0.5 ? 'Giao hàng nhanh' : 'Giao hàng tiết kiệm'),
      trackingCode: `TRK-${order.orderCode}`,
    });
    await stampShipment(pool, order.orderId, shp.shipmentCode, dispatchedAt);
    await completeSalesOrder(pool, 'WAREHOUSE', order.orderId);
    const { rows: [sRow] } = await pool.query('SELECT id FROM shipments WHERE shipment_code = $1', [shp.shipmentCode]);
    return { ...order, shipmentId: sRow.id, shipmentCode: shp.shipmentCode };
  }

  /**
   * Lập PO -> duyệt -> gửi -> nhận hàng (mặc định quy đổi qua unitIdx của SKU; mặc định 'carton' = nhập theo Thùng).
   */
  async function receivePoStep({ supplierId, reason, items, createdAt, approvedAt, sentAt, receipts }) {
    const po = await createPurchaseOrder(pool, 'WAREHOUSE', { supplierId, reason, items });
    await submitPurchaseOrder(pool, 'WAREHOUSE', po.poId);
    await approvePurchaseOrder(pool, 'MANAGER', po.poId);
    await sendPurchaseOrder(pool, 'WAREHOUSE', po.poId);
    await stampPoLifecycle(pool, po.poId, { createdAt, approvedAt, sentAt });

    const { rows: poLines } = await pool.query(
      `SELECT poi.id, poi.product_unit_id, p.sku
       FROM purchase_order_items poi
       JOIN product_units pu ON pu.id = poi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE poi.purchase_order_id = $1`,
      [po.poId],
    );
    const lineBySku = new Map(poLines.map(l => [l.sku, l]));

    for (const r of receipts) {
      const gr = await receiveGoodsReceipt(pool, 'WAREHOUSE', po.poId, {
        note: r.note,
        items: r.lines.map(l => {
          const pl = lineBySku.get(l.sku);
          const receivedUnitId = l.unitId ?? pl.product_unit_id;
          return { poItemId: pl.id, receivedUnitId, inputQty: l.qty };
        }),
      });
      await stampReceipt(pool, gr.receiptId, r.receivedAt);
      if (gr.poStatus === 'CLOSED') {
        await stampPoLifecycle(pool, po.poId, { closedAt: r.receivedAt });
      }
    }
    return po;
  }

  // W1: phát sinh bình thường + LNS_F2015 bán 6 hộp rồi ngừng kinh doanh
  {
    const d1 = w1Monday;
    const d2 = addDays(w1Monday, 1);
    const d3 = addDays(w1Monday, 2);
    await runCompletedOrder({
      sku: 'LNS246', qtyInput: 10, channel: 'WHOLESALE', customer: custWholesale1,
      createdAt: vnIso(d1, '09:15:00'), confirmedAt: vnIso(d1, '09:40:00'), dispatchedAt: vnIso(d1, '15:00:00'),
    });
    await runCompletedOrder({
      sku: 'LNS217', qtyInput: 2, unitIdx: 1, channel: 'WHOLESALE', customer: custWholesale2, // 2 lốc 6 lon = 12 lon
      createdAt: vnIso(d2, '10:00:00'), confirmedAt: vnIso(d2, '10:20:00'), dispatchedAt: vnIso(d2, '16:15:00'),
    });
    await runCompletedOrder({
      sku: 'LNS_F2015', qtyInput: 6, channel: 'ECOMMERCE', extRef: 'SP-W1-01', customer: custEcom1,
      createdAt: vnIso(d3, '11:20:00'), confirmedAt: vnIso(d3, '11:30:00'), dispatchedAt: vnIso(d3, '16:10:00'),
    });
    await runCompletedOrder({
      sku: 'LNS259', qtyInput: 8, unitIdx: 0, channel: 'ECOMMERCE', extRef: 'TT-W1-02', customer: custEcom2, // bán 8 gói lẻ
      createdAt: vnIso(d3, '14:00:00'), confirmedAt: vnIso(d3, '14:20:00'), dispatchedAt: vnIso(addDays(d3, 1), '10:30:00'),
    });
  }

  // Ngừng kinh doanh LNS_F2015 sau W1 -> vẫn còn H=14 và lịch sử trên báo cáo NXT
  await pool.query("UPDATE products SET is_active = false WHERE sku = 'LNS_F2015'");

  // W2: tuần ít đơn + PO nhập theo Thùng nhận 2 đợt (đợt 1 ở W2, đợt 2 ở W3)
  {
    const w2 = addDays(w1Monday, 7);
    const w3 = addDays(w1Monday, 14);
    await runCompletedOrder({
      sku: 'LNS247', qtyInput: 6, channel: 'WHOLESALE', customer: custWholesale2,
      createdAt: vnIso(addDays(w2, 1), '10:15:00'), confirmedAt: vnIso(addDays(w2, 1), '10:30:00'), dispatchedAt: vnIso(addDays(w2, 1), '16:40:00'),
    });
    await receivePoStep({
      supplierId: supMeizanNamDuong.id,
      reason: 'Nhập theo thùng Nui Meizan (Thùng 12 gói) & Tương ớt Nam Dương (Thùng 12 chai) — giao 2 đợt',
      items: [
        { productUnitId: skuMap.get('LNS259').cartonUnitId, inputQty: 3 }, // 3 Thùng 12 gói = 36 gói
        { productUnitId: skuMap.get('LNS246').cartonUnitId, inputQty: 3 }, // 3 Thùng 12 chai = 36 chai
      ],
      createdAt: vnIso(w2, '08:30:00'),
      approvedAt: vnIso(w2, '09:15:00'),
      sentAt: vnIso(w2, '10:00:00'),
      receipts: [
        {
          note: 'Đợt 1/2: nhận 2 Thùng 12 gói LNS259 (+24 gói) & 2 Thùng 12 chai LNS246 (+24 chai)',
          receivedAt: vnIso(addDays(w2, 3), '14:20:00'),
          lines: [{ sku: 'LNS259', qty: 2 }, { sku: 'LNS246', qty: 2 }],
        },
        {
          note: 'Đợt 2/2: nhận 1 Thùng 12 gói LNS259 (+12 gói) & 1 Thùng 12 chai LNS246 (+12 chai)',
          receivedAt: vnIso(addDays(w3, 1), '11:00:00'),
          lines: [{ sku: 'LNS259', qty: 1 }, { sku: 'LNS246', qty: 1 }],
        },
      ],
    });
  }

  // W3: bán theo gói từ lô nhập thùng + hoàn trả R1->R2 đã duyệt hủy
  {
    const w3 = addDays(w1Monday, 14);
    const ord = await runCompletedOrder({
      sku: 'LNS274', qtyInput: 8, unitIdx: 0, channel: 'ECOMMERCE', extRef: 'SP-W3-01', customer: custEcom1,
      createdAt: vnIso(w3, '09:00:00'), confirmedAt: vnIso(w3, '09:15:00'), dispatchedAt: vnIso(w3, '15:20:00'),
    });
    const { rows: [shipLine] } = await pool.query('SELECT id FROM shipment_items WHERE shipment_id = $1 LIMIT 1', [ord.shipmentId]);
    const ret = await createSalesReturn(pool, 'WAREHOUSE', ord.shipmentId, {
      note: 'Khách trả lại 3 gói Bột chiên giòn Meizan (2 tốt, 1 rách bao bì)',
      items: [{ shipmentItemId: shipLine.id, sellableBaseQty: 2, damagedBaseQty: 1, reason: 'Rách bao bì vận chuyển' }],
    });
    await stampReturnCreated(pool, ret.returnId, vnIso(addDays(w3, 3), '13:15:00'));
    await writeOffSalesReturnDamaged(pool, 'MANAGER', ret.returnId, 'Duyệt hủy 1 gói LNS274 hoàn hỏng');
    await stampReturnWriteOff(pool, ret.returnId, vnIso(addDays(w3, 4), '09:45:00'));

    await runCompletedOrder({
      sku: 'LNS259', qtyInput: 10, unitIdx: 0, channel: 'ECOMMERCE', extRef: 'SP-W3-02', customer: custEcom2,
      createdAt: vnIso(addDays(w3, 2), '10:30:00'), confirmedAt: vnIso(addDays(w3, 2), '10:45:00'), dispatchedAt: vnIso(addDays(w3, 2), '16:15:00'),
    });
  }

  // W4: TUẦN KHÔNG PHÁT SINH (bỏ trống hoàn toàn)

  // W5: thiếu hàng (bán theo gói) -> mua bù theo Thùng -> Sales xác nhận lại (S2 -> S4 -> S5)
  {
    const w5 = addDays(w1Monday, 28);
    // LNS260 hiện H=24 gói -> đặt 28 gói để thành đơn nháp thiếu 4 gói
    const shortOrder = await createDraftOrder(pool, 'SALES', {
      channel: 'ECOMMERCE',
      externalOrderRef: 'SP-W5-SHORT',
      customerId: custEcom2.id,
      shipToAddress: custEcom2.default_ship_to,
      billToAddress: custEcom2.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS260').baseUnitId, inputQty: 28 }],
    });
    await stampOrderCreated(pool, shortOrder.orderId, vnIso(w5, '09:10:00'));
    const failedConfirm = await confirmSalesOrder(pool, 'SALES', shortOrder.orderId);
    if (failedConfirm.ok) throw new Error('Dự kiến đơn thiếu hàng LNS260 nhưng lại đủ tồn.');

    await receivePoStep({
      supplierId: supMeizanNamDuong.id,
      reason: `Mua bù theo thùng (Thùng 24 gói) cho đơn thiếu ${shortOrder.orderCode}`,
      items: [{ productUnitId: skuMap.get('LNS260').cartonUnitId, inputQty: 2 }], // 2 Thùng 24 gói = 48 gói
      createdAt: vnIso(addDays(w5, 1), '08:45:00'),
      approvedAt: vnIso(addDays(w5, 1), '10:00:00'),
      sentAt: vnIso(addDays(w5, 1), '10:30:00'),
      receipts: [
        {
          note: 'Nhập 2 Thùng 24 gói Bún tươi Meizan (+48 gói)',
          receivedAt: vnIso(addDays(w5, 2), '14:00:00'),
          lines: [{ sku: 'LNS260', qty: 2 }],
        },
      ],
    });
    const okConfirm = await confirmSalesOrder(pool, 'SALES', shortOrder.orderId);
    if (!okConfirm.ok) throw new Error('Sau nhập bù theo thùng phải xác nhận được đơn LNS260.');
    await stampOrderConfirmed(pool, shortOrder.orderId, vnIso(addDays(w5, 2), '15:30:00'));
    await startPackingOrder(pool, 'WAREHOUSE', shortOrder.orderId);
    const shp = await dispatchSalesOrder(pool, 'WAREHOUSE', shortOrder.orderId, {
      carrierMethod: 'Giao hàng nhanh',
      trackingCode: 'TRK-W5-SHORT',
    });
    await stampShipment(pool, shortOrder.orderId, shp.shipmentCode, vnIso(addDays(w5, 3), '11:00:00'));
    await completeSalesOrder(pool, 'WAREHOUSE', shortOrder.orderId);

    await runCompletedOrder({
      sku: 'LNS233', qtyInput: 12, channel: 'WHOLESALE', customer: custWholesale1,
      createdAt: vnIso(addDays(w5, 4), '09:30:00'), confirmedAt: vnIso(addDays(w5, 4), '09:50:00'), dispatchedAt: vnIso(addDays(w5, 4), '15:40:00'),
    });
  }

  // W6: tuần ít đơn (1 đơn)
  {
    const w6 = addDays(w1Monday, 35);
    await runCompletedOrder({
      sku: 'LNS_F2003', qtyInput: 10, channel: 'WHOLESALE', customer: custWholesale1,
      createdAt: vnIso(addDays(w6, 2), '10:00:00'), confirmedAt: vnIso(addDays(w6, 2), '10:15:00'), dispatchedAt: vnIso(addDays(w6, 2), '15:30:00'),
    });
  }

  // W7: PO nhập theo Thùng + xuất sỉ theo Thùng & xuất sàn theo Gói
  {
    const w7 = addDays(w1Monday, 42);
    await receivePoStep({
      supplierId: supMeizanNamDuong.id,
      reason: 'Nhập theo thùng chuẩn bị cao điểm: Nui Meizan (Thùng 12 gói) & Bột chiên giòn (Thùng 10 gói)',
      items: [
        { productUnitId: skuMap.get('LNS259').cartonUnitId, inputQty: 3 }, // 36 gói
        { productUnitId: skuMap.get('LNS274').cartonUnitId, inputQty: 2 }, // 20 gói
      ],
      createdAt: vnIso(w7, '08:30:00'),
      approvedAt: vnIso(w7, '09:00:00'),
      sentAt: vnIso(w7, '09:30:00'),
      receipts: [
        {
          note: 'Nhập 3 Thùng LNS259 (+36 gói) & 2 Thùng LNS274 (+20 gói)',
          receivedAt: vnIso(addDays(w7, 1), '13:30:00'),
          lines: [{ sku: 'LNS259', qty: 3 }, { sku: 'LNS274', qty: 2 }],
        },
      ],
    });
    await runCompletedOrder({
      sku: 'LNS246', qtyInput: 1, unitIdx: 1, channel: 'WHOLESALE', customer: custWholesale1, // 1 Thùng 12 chai
      createdAt: vnIso(addDays(w7, 2), '09:00:00'), confirmedAt: vnIso(addDays(w7, 2), '09:20:00'), dispatchedAt: vnIso(addDays(w7, 2), '16:00:00'),
    });
    await runCompletedOrder({
      sku: 'LNS259', qtyInput: 15, unitIdx: 0, channel: 'ECOMMERCE', extRef: 'SP-W7-02', customer: custEcom1, // bán 15 gói lẻ
      createdAt: vnIso(addDays(w7, 4), '14:15:00'), confirmedAt: vnIso(addDays(w7, 4), '14:30:00'), dispatchedAt: vnIso(addDays(w7, 4), '17:00:00'),
    });
  }

  // W8: TUẦN CAO ĐIỂM 1 (6 đơn 2 kênh + PO đồ uống nhập theo Thùng)
  {
    const w8 = addDays(w1Monday, 49);
    await receivePoStep({
      supplierId: supColorManHillway.id,
      reason: 'Nhập đồ uống cao điểm tuần 8 (Thùng 24 lon & Thùng 48 ly)',
      items: [
        { productUnitId: skuMap.get('LNS217').cartonUnitId, inputQty: 2 }, // 48 lon
        { productUnitId: skuMap.get('LNS233').cartonUnitId, inputQty: 1 }, // 48 ly
      ],
      createdAt: vnIso(w8, '08:15:00'),
      approvedAt: vnIso(w8, '08:45:00'),
      sentAt: vnIso(w8, '09:00:00'),
      receipts: [
        {
          note: 'Nhập cao điểm W8 (2 Thùng LNS217, 1 Thùng LNS233)',
          receivedAt: vnIso(w8, '14:30:00'),
          lines: [{ sku: 'LNS217', qty: 2 }, { sku: 'LNS233', qty: 1 }],
        },
      ],
    });
    const picks = [
      { sku: 'LNS246', qty: 12, unitIdx: 0, ch: 'WHOLESALE', cust: custWholesale1, d: 1 },
      { sku: 'LNS259', qty: 12, unitIdx: 0, ch: 'ECOMMERCE', cust: custEcom1, ext: 'SP-W8-01', d: 1 },
      { sku: 'LNS217', qty: 1, unitIdx: 2, ch: 'WHOLESALE', cust: custWholesale2, d: 2 }, // 1 Thùng 24 lon
      { sku: 'LNS260', qty: 10, unitIdx: 0, ch: 'ECOMMERCE', cust: custEcom2, ext: 'TT-W8-02', d: 3 },
      { sku: 'LNS269', qty: 8, unitIdx: 0, ch: 'ECOMMERCE', cust: custEcom1, ext: 'SP-W8-03', d: 4 },
      { sku: 'LNS264', qty: 10, unitIdx: 0, ch: 'WHOLESALE', cust: custWholesale2, d: 4 },
    ];
    for (let i = 0; i < picks.length; i++) {
      const p = picks[i];
      const day = addDays(w8, p.d);
      await runCompletedOrder({
        sku: p.sku,
        qtyInput: p.qty,
        unitIdx: p.unitIdx,
        channel: p.ch,
        extRef: p.ext,
        customer: p.cust,
        createdAt: vnIso(day, `${String(9 + i).padStart(2, '0')}:10:00`),
        confirmedAt: vnIso(day, `${String(9 + i).padStart(2, '0')}:25:00`),
        dispatchedAt: vnIso(day, '16:30:00'),
      });
    }
  }

  // W9: hỏng tại kho + duyệt hủy (X3) + hủy nháp + void hóa đơn trong kỳ
  {
    const w9 = addDays(w1Monday, 56);
    const dmg1 = await createDamageRecord(pool, 'WAREHOUSE', {
      productId: skuMap.get('LNS246').id,
      qtyBase: 4,
      reason: 'Vỡ chai tương ớt Nam Dương khi bốc xếp tuần 9',
    });
    await stampDamageCreated(pool, dmg1.damageId, vnIso(addDays(w9, 1), '10:00:00'));
    await writeOffDamageRecord(pool, 'MANAGER', dmg1.damageId, 'Duyệt hủy 4 chai LNS246 hỏng W9');
    await stampDamageResolved(pool, dmg1.damageId, vnIso(addDays(w9, 1), '15:00:00'));

    const dmg2 = await createDamageRecord(pool, 'WAREHOUSE', {
      productId: skuMap.get('LNS259').id,
      qtyBase: 2,
      reason: 'Rách bao bì Nui Meizan tại kho tuần 9',
    });
    await stampDamageCreated(pool, dmg2.damageId, vnIso(addDays(w9, 2), '09:30:00'));
    await writeOffDamageRecord(pool, 'MANAGER', dmg2.damageId, 'Duyệt hủy 2 gói LNS259 rách bao');
    await stampDamageResolved(pool, dmg2.damageId, vnIso(addDays(w9, 2), '14:00:00'));

    const draftCancel = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: custWholesale2.id,
      shipToAddress: custWholesale2.default_ship_to,
      billToAddress: custWholesale2.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS233').baseUnitId, inputQty: 6 }],
    });
    await stampOrderCreated(pool, draftCancel.orderId, vnIso(addDays(w9, 2), '11:00:00'));
    await cancelSalesOrder(pool, 'SALES', draftCancel.orderId);

    const sameMonthVoid = await createDraftOrder(pool, 'SALES', {
      channel: 'ECOMMERCE',
      externalOrderRef: 'SP-W9-VOID',
      customerId: custEcom1.id,
      shipToAddress: custEcom1.default_ship_to,
      billToAddress: custEcom1.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS247').baseUnitId, inputQty: 5 }],
    });
    await stampOrderCreated(pool, sameMonthVoid.orderId, vnIso(addDays(w9, 3), '09:00:00'));
    await confirmSalesOrder(pool, 'SALES', sameMonthVoid.orderId);
    await stampOrderConfirmed(pool, sameMonthVoid.orderId, vnIso(addDays(w9, 3), '09:20:00'));
    await cancelSalesOrder(pool, 'SALES', sameMonthVoid.orderId);
    await stampOrderCancelled(pool, sameMonthVoid.orderId, vnIso(addDays(w9, 4), '14:00:00'));
  }

  // W10: TUẦN CAO ĐIỂM 2 (6 đơn 2 kênh + hoàn tốt)
  {
    const w10 = addDays(w1Monday, 63);
    const items = [
      { sku: 'LNS259', qty: 14, unitIdx: 0, ch: 'WHOLESALE', cust: custWholesale1, d: 0 },
      { sku: 'LNS246', qty: 10, unitIdx: 0, ch: 'ECOMMERCE', cust: custEcom1, ext: 'SP-W10-01', d: 1 },
      { sku: 'LNS247', qty: 8, unitIdx: 0, ch: 'ECOMMERCE', cust: custEcom2, ext: 'TT-W10-02', d: 2 },
      { sku: 'LNS274', qty: 1, unitIdx: 1, ch: 'WHOLESALE', cust: custWholesale2, d: 2 }, // 1 Thùng 10 gói
      { sku: 'LNS233', qty: 18, unitIdx: 0, ch: 'ECOMMERCE', cust: custEcom1, ext: 'SP-W10-03', d: 3 },
      { sku: 'LNS_F2003', qty: 12, unitIdx: 0, ch: 'WHOLESALE', cust: custWholesale1, d: 4 },
    ];
    let nuiOrder = null;
    let chiliOrder = null;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const day = addDays(w10, it.d);
      const completed = await runCompletedOrder({
        sku: it.sku,
        qtyInput: it.qty,
        unitIdx: it.unitIdx,
        channel: it.ch,
        extRef: it.ext,
        customer: it.cust,
        createdAt: vnIso(day, `${String(9 + (i % 4)).padStart(2, '0')}:30:00`),
        confirmedAt: vnIso(day, `${String(9 + (i % 4)).padStart(2, '0')}:45:00`),
        dispatchedAt: vnIso(day, '16:15:00'),
      });
      if (it.sku === 'LNS259') nuiOrder = completed;
      if (it.sku === 'LNS246') chiliOrder = completed;
    }
    if (nuiOrder) {
      const { rows: [sl] } = await pool.query('SELECT id FROM shipment_items WHERE shipment_id = $1 LIMIT 1', [nuiOrder.shipmentId]);
      const ret = await createSalesReturn(pool, 'WAREHOUSE', nuiOrder.shipmentId, {
        note: 'Hoàn 2 gói Nui Meizan còn nguyên tem',
        items: [{ shipmentItemId: sl.id, sellableBaseQty: 2, damagedBaseQty: 0, reason: 'Khách đổi quy cách' }],
      });
      await stampReturnCreated(pool, ret.returnId, vnIso(addDays(w10, 5), '10:15:00'));
    }
    if (chiliOrder) {
      const { rows: [sl] } = await pool.query('SELECT id FROM shipment_items WHERE shipment_id = $1 LIMIT 1', [chiliOrder.shipmentId]);
      const ret = await createSalesReturn(pool, 'WAREHOUSE', chiliOrder.shipmentId, {
        note: 'Hoàn 2 chai Tương ớt Sriracha còn nguyên niêm phong',
        items: [{ shipmentItemId: sl.id, sellableBaseQty: 2, damagedBaseQty: 0, reason: 'Khách đặt nhầm dung tích' }],
      });
      await stampReturnCreated(pool, ret.returnId, vnIso(addDays(w10, 5), '11:00:00'));
    }
  }

  // Ca ranh giới tháng: hóa đơn phát hành cuối tháng trước, void ngày 01 tháng hiện tại
  {
    const prevLast = prevMonthLastDay(refDate);
    const curFirst = firstDayOfMonth(refDate);
    const crossOrder = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: custWholesale1.id,
      shipToAddress: custWholesale1.default_ship_to,
      billToAddress: custWholesale1.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS246').baseUnitId, inputQty: 5 }],
    });
    await stampOrderCreated(pool, crossOrder.orderId, vnIso(prevLast, '18:00:00'));
    await confirmSalesOrder(pool, 'SALES', crossOrder.orderId);
    await stampOrderConfirmed(pool, crossOrder.orderId, vnIso(prevLast, '22:15:00'));
    await cancelSalesOrder(pool, 'SALES', crossOrder.orderId);
    await stampOrderCancelled(pool, crossOrder.orderId, vnIso(curFirst, '08:30:00'));
  }

  // W11: PO nhập theo Thùng + trả hàng hỏng chờ duyệt hủy (D=2)
  {
    const w11 = addDays(w1Monday, 70);
    await receivePoStep({
      supplierId: supMeizanNamDuong.id,
      reason: 'Nhập bổ sung theo thùng chuẩn bị tuần 12',
      items: [
        { productUnitId: skuMap.get('LNS246').cartonUnitId, inputQty: 2 }, // 24 chai
        { productUnitId: skuMap.get('LNS259').cartonUnitId, inputQty: 2 }, // 24 gói
        { productUnitId: skuMap.get('LNS247').cartonUnitId, inputQty: 1 }, // 12 chai
      ],
      createdAt: vnIso(w11, '08:00:00'),
      approvedAt: vnIso(w11, '09:00:00'),
      sentAt: vnIso(w11, '09:30:00'),
      receipts: [
        {
          note: 'Nhập 2 Thùng LNS246, 2 Thùng LNS259 & 1 Thùng LNS247',
          receivedAt: vnIso(addDays(w11, 2), '14:00:00'),
          lines: [
            { sku: 'LNS246', qty: 2 },
            { sku: 'LNS259', qty: 2 },
            { sku: 'LNS247', qty: 1 },
          ],
        },
      ],
    });

    // Hoàn trả có 2 gói hỏng bao bì chờ Manager duyệt hủy
    const retPendingOrd = await runCompletedOrder({
      sku: 'LNS260',
      qtyInput: 6,
      channel: 'ECOMMERCE',
      extRef: 'SP-W11-RET',
      customer: custEcom2,
      createdAt: vnIso(addDays(w11, 3), '09:30:00'),
      confirmedAt: vnIso(addDays(w11, 3), '09:50:00'),
      dispatchedAt: vnIso(addDays(w11, 3), '15:45:00'),
    });
    const { rows: [sl] } = await pool.query('SELECT id FROM shipment_items WHERE shipment_id = $1 LIMIT 1', [retPendingOrd.shipmentId]);
    const pendingRet = await createSalesReturn(pool, 'WAREHOUSE', retPendingOrd.shipmentId, {
      note: 'Hoàn trả Bún tươi Meizan có 2 gói rách túi chờ Quản lý duyệt hủy',
      items: [{ shipmentItemId: sl.id, sellableBaseQty: 1, damagedBaseQty: 2, reason: 'Ẩm rách bao bì khi vận chuyển' }],
    });
    await stampReturnCreated(pool, pendingRet.returnId, vnIso(addDays(w11, 5), '11:20:00'));
  }

  // Hàng đợi trực tiếp trong W12 / refDate
  // 1. Đơn PACKING bị chặn bởi cách ly hỏng hàng (X3) trên LNS264
  {
    const blockedDay = addDays(refDate, -1) >= w12Monday ? addDays(refDate, -1) : refDate;
    const { rows: [miBal] } = await pool.query(
      'SELECT (on_hand_qty - quarantine_qty - reserved_qty)::int AS v FROM inventory_balances WHERE product_id = $1',
      [skuMap.get('LNS264').id],
    );
    const orderQty = Math.max(4, miBal.v - 1);
    const blockedOrd = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: custWholesale1.id,
      shipToAddress: custWholesale1.default_ship_to,
      billToAddress: custWholesale1.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS264').baseUnitId, inputQty: orderQty }],
    });
    await stampOrderCreated(pool, blockedOrd.orderId, vnIso(blockedDay, '08:40:00'));
    await confirmSalesOrder(pool, 'SALES', blockedOrd.orderId);
    await stampOrderConfirmed(pool, blockedOrd.orderId, vnIso(blockedDay, '09:00:00'));
    await startPackingOrder(pool, 'WAREHOUSE', blockedOrd.orderId);

    // Cách ly 3 gói -> nhả giữ 2 gói trên blockedOrd và đưa LNS264 xuống dưới ngưỡng (H-Q=11 < 15)
    const liveDmg = await createDamageRecord(pool, 'WAREHOUSE', {
      productId: skuMap.get('LNS264').id,
      qtyBase: 3,
      reason: `Móp vỡ gói mì trứng khi soạn đơn ${blockedOrd.orderCode}`,
    });
    await stampDamageCreated(pool, liveDmg.damageId, vnIso(blockedDay, '14:10:00'));
  }

  // 2. Đưa LNS247 xuống dưới ngưỡng đặt lại (15 chai) để Kho thấy 2 SKU dưới ngưỡng (LNS264 & LNS247)
  {
    const { rows: [chiliSmallBal] } = await pool.query(
      'SELECT (on_hand_qty - quarantine_qty - reserved_qty)::int AS v FROM inventory_balances WHERE product_id = $1',
      [skuMap.get('LNS247').id],
    );
    if (chiliSmallBal.v > 10) {
      const d = addDays(refDate, -1) >= w12Monday ? addDays(refDate, -1) : refDate;
      await runCompletedOrder({
        sku: 'LNS247',
        qtyInput: chiliSmallBal.v - 8,
        channel: 'ECOMMERCE',
        extRef: 'SP-W12-LOW',
        customer: custEcom1,
        createdAt: vnIso(d, '10:00:00'),
        confirmedAt: vnIso(d, '10:15:00'),
        dispatchedAt: vnIso(d, '15:00:00'),
      });
    }
  }

  // 3. Đơn mới hôm nay (3 đơn tạo trong refDate: 2 Bán sỉ, 1 Đơn sàn) + hàng đợi Chờ soạn / Sẵn sàng bàn giao
  {
    const c1 = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: custWholesale2.id,
      shipToAddress: custWholesale2.default_ship_to,
      billToAddress: custWholesale2.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS246').baseUnitId, inputQty: 6 }],
    });
    await stampOrderCreated(pool, c1.orderId, vnIso(refDate, '08:15:00'));
    await confirmSalesOrder(pool, 'SALES', c1.orderId);
    await stampOrderConfirmed(pool, c1.orderId, vnIso(refDate, '08:25:00'));

    const c2 = await createDraftOrder(pool, 'SALES', {
      channel: 'ECOMMERCE',
      externalOrderRef: 'SP-TODAY-01',
      customerId: custEcom2.id,
      shipToAddress: custEcom2.default_ship_to,
      billToAddress: custEcom2.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS259').baseUnitId, inputQty: 8 }], // bán 8 gói lẻ
    });
    await stampOrderCreated(pool, c2.orderId, vnIso(refDate, '09:10:00'));
    await confirmSalesOrder(pool, 'SALES', c2.orderId);
    await stampOrderConfirmed(pool, c2.orderId, vnIso(refDate, '09:20:00'));

    const p1 = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: custWholesale1.id,
      shipToAddress: custWholesale1.default_ship_to,
      billToAddress: custWholesale1.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS246').baseUnitId, inputQty: 5 }],
    });
    await stampOrderCreated(pool, p1.orderId, vnIso(refDate, '09:45:00'));
    await confirmSalesOrder(pool, 'SALES', p1.orderId);
    await stampOrderConfirmed(pool, p1.orderId, vnIso(refDate, '09:50:00'));
    await startPackingOrder(pool, 'WAREHOUSE', p1.orderId);
  }

  // 4. Nháp đủ tồn (3) & Nháp thiếu hàng (2)
  {
    const readyDefs = [
      { sku: 'LNS246', qty: 3, channel: 'WHOLESALE', extRef: null, cust: custWholesale1 },
      { sku: 'LNS259', qty: 4, channel: 'ECOMMERCE', extRef: 'TT-DRAFT-2', cust: custEcom1 },
      { sku: 'LNS269', qty: 5, channel: 'WHOLESALE', extRef: null, cust: custWholesale2 },
    ];
    for (let i = 0; i < readyDefs.length; i++) {
      const rd = readyDefs[i];
      const dr = await createDraftOrder(pool, 'SALES', {
        channel: rd.channel,
        externalOrderRef: rd.extRef,
        customerId: rd.cust.id,
        shipToAddress: rd.cust.default_ship_to,
        billToAddress: rd.cust.default_bill_to,
        items: [{ productUnitId: skuMap.get(rd.sku).baseUnitId, inputQty: rd.qty }],
      });
      await stampOrderCreated(pool, dr.orderId, vnIso(addDays(refDate, -1), `1${i + 1}:00:00`));
    }

    const sd1 = await createDraftOrder(pool, 'SALES', {
      channel: 'ECOMMERCE',
      externalOrderRef: 'SP-SHORT-LIVE-1',
      customerId: custEcom1.id,
      shipToAddress: custEcom1.default_ship_to,
      billToAddress: custEcom1.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS247').baseUnitId, inputQty: 20 }],
    });
    await stampOrderCreated(pool, sd1.orderId, vnIso(addDays(refDate, -1), '16:10:00'));

    const sd2 = await createDraftOrder(pool, 'SALES', {
      channel: 'WHOLESALE',
      customerId: custWholesale2.id,
      shipToAddress: custWholesale2.default_ship_to,
      billToAddress: custWholesale2.default_bill_to,
      items: [{ productUnitId: skuMap.get('LNS264').baseUnitId, inputQty: 15 }],
    });
    await stampOrderCreated(pool, sd2.orderId, vnIso(addDays(refDate, -1), '16:30:00'));
  }

  // 5. Hàng đợi PO (đều đặt/nhận bằng quy cách Thùng): 2 PENDING_APPROVAL (Manager) + 1 PARTIALLY_RECEIVED + 1 OPEN (Warehouse)
  {
    const pend1 = await createPurchaseOrder(pool, 'WAREHOUSE', {
      supplierId: supMeizanNamDuong.id,
      reason: 'Mua bù 2 Thùng 12 gói LNS264 thiếu giữ và dưới ngưỡng',
      items: [{ productUnitId: skuMap.get('LNS264').cartonUnitId, inputQty: 2 }], // 24 gói
    });
    await submitPurchaseOrder(pool, 'WAREHOUSE', pend1.poId);
    await stampPoLifecycle(pool, pend1.poId, { createdAt: vnIso(addDays(refDate, -1), '15:00:00') });

    const pend2 = await createPurchaseOrder(pool, 'WAREHOUSE', {
      supplierId: supMeizanNamDuong.id,
      reason: 'Nhập 3 Thùng 12 chai LNS247 do tồn dưới ngưỡng (H - Q < 15)',
      items: [{ productUnitId: skuMap.get('LNS247').cartonUnitId, inputQty: 3 }], // 36 chai
    });
    await submitPurchaseOrder(pool, 'WAREHOUSE', pend2.poId);
    await stampPoLifecycle(pool, pend2.poId, { createdAt: vnIso(refDate, '08:00:00') });

    // PO nhận 1 phần bằng Thùng 12 gói (nhận 1/3 thùng = +12 gói, còn 2 thùng = 24 gói đang về)
    const partPo = await createPurchaseOrder(pool, 'WAREHOUSE', {
      supplierId: supMeizanNamDuong.id,
      reason: 'Nhập bổ sung Nui Meizan theo Thùng 12 gói (giao 2 đợt)',
      items: [{ productUnitId: skuMap.get('LNS259').cartonUnitId, inputQty: 3 }], // 36 gói
    });
    await submitPurchaseOrder(pool, 'WAREHOUSE', partPo.poId);
    await approvePurchaseOrder(pool, 'MANAGER', partPo.poId);
    await sendPurchaseOrder(pool, 'WAREHOUSE', partPo.poId);
    await stampPoLifecycle(pool, partPo.poId, {
      createdAt: vnIso(addDays(refDate, -2), '09:00:00'),
      approvedAt: vnIso(addDays(refDate, -2), '10:00:00'),
      sentAt: vnIso(addDays(refDate, -2), '10:30:00'),
    });
    const { rows: [partLine] } = await pool.query(
      'SELECT id, product_unit_id FROM purchase_order_items WHERE purchase_order_id = $1',
      [partPo.poId],
    );
    const partGr = await receiveGoodsReceipt(pool, 'WAREHOUSE', partPo.poId, {
      note: 'Đã nhận 1/3 Thùng 12 gói LNS259 (+12 gói), còn 2 Thùng (24 gói) chờ giao',
      items: [{ poItemId: partLine.id, receivedUnitId: partLine.product_unit_id, inputQty: 1 }],
    });
    await stampReceipt(pool, partGr.receiptId, vnIso(addDays(refDate, -1), '15:30:00'));

    // PO OPEN chờ nhận đợt đầu
    const openPo = await createPurchaseOrder(pool, 'WAREHOUSE', {
      supplierId: supColorManHillway.id,
      reason: 'Đặt bổ sung 2 Thùng 24 lon Nước mát Sài Gòn LNS217',
      items: [{ productUnitId: skuMap.get('LNS217').cartonUnitId, inputQty: 2 }], // 48 lon
    });
    await submitPurchaseOrder(pool, 'WAREHOUSE', openPo.poId);
    await approvePurchaseOrder(pool, 'MANAGER', openPo.poId);
    await sendPurchaseOrder(pool, 'WAREHOUSE', openPo.poId);
    await stampPoLifecycle(pool, openPo.poId, {
      createdAt: vnIso(addDays(refDate, -1), '11:00:00'),
      approvedAt: vnIso(addDays(refDate, -1), '11:30:00'),
      sentAt: vnIso(addDays(refDate, -1), '12:00:00'),
    });
  }

  void replenishOrderReservations;


  await assertJournalMatches(pool);
  await pool.query('INSERT INTO demo_seed_versions (version, scenario_seed) VALUES ($1, $2)', [DEMO_12W_VERSION, seed]);

  console.log(
    `Đã sinh dữ liệu mô phỏng 12 tuần (${DEMO_12W_VERSION}, 12 SKU từ SDL_InternSWE_2026.pdf trang 5, giá VND giả lập theo 1 USD = ${SIMULATED_VND_PER_USD.toLocaleString('vi-VN')} VND) trên DB ${dbRow.db} · seed=${seed} · refDate=${refDate}.`,
  );
  return { alreadySeeded: false, db: dbRow.db, seed, refDate, w1Monday, w12Monday };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/'));
if (isMain) {
  const url = process.env.OMS_DEMO_DATABASE_URL;
  if (!url) throw new Error('Thiếu OMS_DEMO_DATABASE_URL.');
  const pool = new pg.Pool({ connectionString: checkedDemoUrl(url).href, max: 4 });
  try {
    await seedDemo12Weeks(pool, {
      seed: process.env.OMS_DEMO_SEED ? Number(process.env.OMS_DEMO_SEED) : 20261209,
      refDate: process.env.OMS_DEMO_REF_DATE || '2026-12-09',
    });
  } finally {
    await pool.end();
  }
}
