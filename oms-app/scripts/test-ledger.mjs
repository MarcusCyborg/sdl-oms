import assert from 'node:assert/strict';

export async function assertJournalMatches(db) {
  const { rows } = await db.query(`SELECT p.id, p.sku,
      b.on_hand_qty, b.reserved_qty, b.quarantine_qty, b.returned_damaged_qty,
      b.on_hand_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND'), 0)::int AS h,
      b.reserved_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RESERVED'), 0)::int AS r,
      b.quarantine_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'QUARANTINE'), 0)::int AS q,
      b.returned_damaged_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RETURNED_DAMAGED'), 0)::int AS d
    FROM products p
    LEFT JOIN inventory_balances b ON b.product_id = p.id
    LEFT JOIN stock_movements m ON m.product_id = p.id
    GROUP BY p.id, p.sku, b.product_id ORDER BY p.sku`);
  assert.ok(rows.length > 0, 'Phải có SKU để đối chiếu sổ kho.');
  for (const row of rows) {
    assert.deepEqual({ h: row.h, r: row.r, q: row.q, d: row.d }, { h: 0, r: 0, q: 0, d: 0 }, row.sku);
    assert.ok(row.on_hand_qty >= 0 && row.reserved_qty >= 0 && row.quarantine_qty >= 0 && row.returned_damaged_qty >= 0, `${row.sku} âm số dư`);
    assert.ok(row.reserved_qty + row.quarantine_qty <= row.on_hand_qty, `${row.sku} vi phạm R + Q <= H`);
  }

  // Kiểm tra tổng giữ theo từng dòng bán bằng đúng R của từng SKU và không âm / không vượt nhu cầu dòng
  const { rows: lineReservedBySku } = await db.query(`
    SELECT p.sku,
      b.reserved_qty AS balance_r,
      COALESCE(SUM(line_res.qty), 0)::int AS line_sum_r
    FROM products p
    JOIN inventory_balances b ON b.product_id = p.id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(sm.qty_delta), 0)::int AS qty
      FROM sales_order_items soi
      JOIN product_units pu ON pu.id = soi.product_unit_id
      LEFT JOIN stock_movements sm ON sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
      WHERE pu.product_id = p.id
      GROUP BY soi.id
    ) line_res ON true
    GROUP BY p.sku, b.reserved_qty
    ORDER BY p.sku
  `);
  for (const row of lineReservedBySku) {
    assert.equal(row.line_sum_r, row.balance_r, `${row.sku}: tổng giữ theo dòng (${row.line_sum_r}) != R (${row.balance_r})`);
  }

  const { rows: badLineHolds } = await db.query(`
    SELECT soi.id, so.order_code, so.status, soi.base_qty,
      COALESCE(SUM(sm.qty_delta), 0)::int AS held,
      bool_or(sm.id IS NOT NULL AND pu.product_id <> sm.product_id) AS wrong_sku
    FROM sales_order_items soi
    JOIN sales_orders so ON so.id = soi.sales_order_id
    JOIN product_units pu ON pu.id = soi.product_unit_id
    LEFT JOIN stock_movements sm ON sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
    GROUP BY soi.id, so.order_code, so.status, soi.base_qty
    HAVING COALESCE(SUM(sm.qty_delta), 0) < 0
      OR COALESCE(SUM(sm.qty_delta), 0) > soi.base_qty
      OR (so.status NOT IN ('CONFIRMED', 'PACKING') AND COALESCE(SUM(sm.qty_delta), 0) <> 0)
      OR COALESCE(bool_or(sm.id IS NOT NULL AND pu.product_id <> sm.product_id), false)
  `);
  assert.deepEqual(badLineHolds, [], `Dòng bán có lượng giữ hoặc liên kết SKU bất thường: ${JSON.stringify(badLineHolds)}`);

  // Kiểm tra truy ngược ref_type/ref_id của mọi dòng stock_movements về đúng chứng từ & SKU
  const { rows: [tables] } = await db.query(`
    SELECT
      to_regclass('public.shipments') IS NOT NULL AS has_shipments,
      to_regclass('public.damage_records') IS NOT NULL AS has_damage,
      to_regclass('public.sales_returns') IS NOT NULL AS has_returns
  `);

  const { rows: orphanMovements } = await db.query(`
    SELECT m.id, m.movement_type, m.ref_type, m.ref_id, m.product_id
    FROM stock_movements m
    WHERE
      (m.ref_type = 'GOODS_RECEIPT' AND NOT EXISTS (
        SELECT 1 FROM goods_receipts gr
        JOIN goods_receipt_items gri ON gri.goods_receipt_id = gr.id
        JOIN product_units pu ON pu.id = gri.received_unit_id
        WHERE gr.id = m.ref_id AND pu.product_id = m.product_id
      ))
      OR (m.ref_type = 'SALES_ORDER' AND NOT EXISTS (
        SELECT 1 FROM sales_orders so
        JOIN sales_order_items soi ON soi.sales_order_id = so.id
        JOIN product_units pu ON pu.id = soi.product_unit_id
        WHERE so.id = m.ref_id AND pu.product_id = m.product_id
          AND (m.sales_order_item_id IS NULL OR (soi.id = m.sales_order_item_id AND soi.sales_order_id = so.id))
      ))
      ${tables.has_shipments ? `
      OR (m.ref_type = 'SHIPMENT' AND NOT EXISTS (
        SELECT 1 FROM shipments shp
        JOIN shipment_items si ON si.shipment_id = shp.id
        JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
        JOIN product_units pu ON pu.id = soi.product_unit_id
        WHERE shp.id = m.ref_id AND pu.product_id = m.product_id
          AND (m.sales_order_item_id IS NULL OR si.sales_order_item_id = m.sales_order_item_id)
      ))` : ''}
      ${tables.has_damage ? `
      OR (m.ref_type = 'DAMAGE_RECORD' AND NOT EXISTS (
        SELECT 1 FROM damage_records dmg
        WHERE dmg.id = m.ref_id AND dmg.product_id = m.product_id
      ))` : ''}
      ${tables.has_returns ? `
      OR (m.ref_type = 'SALES_RETURN' AND NOT EXISTS (
        SELECT 1 FROM sales_returns sr
        JOIN sales_return_items sri ON sri.sales_return_id = sr.id
        JOIN shipment_items si ON si.id = sri.shipment_item_id
        JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
        JOIN product_units pu ON pu.id = soi.product_unit_id
        WHERE sr.id = m.ref_id AND pu.product_id = m.product_id
      ))` : ''}
  `);
  assert.deepEqual(orphanMovements, [], `Biến động kho trỏ sai chứng từ/SKU: ${JSON.stringify(orphanMovements)}`);

  console.log(`PASS Journal reconciliation: ${rows.length} SKU, chênh H/R/Q/D = 0/0/0/0 từng SKU, khớp giữ theo dòng & truy chứng từ.`);
}
