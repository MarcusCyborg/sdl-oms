import assert from 'node:assert/strict';

export async function assertJournalMatches(db) {
  const { rows } = await db.query(`SELECT p.sku,
      b.on_hand_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'ON_HAND'), 0)::int AS h,
      b.reserved_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RESERVED'), 0)::int AS r,
      b.quarantine_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'QUARANTINE'), 0)::int AS q,
      b.returned_damaged_qty - COALESCE(SUM(m.qty_delta) FILTER (WHERE m.balance_bucket = 'RETURNED_DAMAGED'), 0)::int AS d
    FROM products p
    LEFT JOIN inventory_balances b ON b.product_id = p.id
    LEFT JOIN stock_movements m ON m.product_id = p.id
    GROUP BY p.sku, b.product_id ORDER BY p.sku`);
  assert.ok(rows.length > 0, 'Phải có SKU để đối chiếu sổ kho.');
  for (const { sku, ...delta } of rows) assert.deepEqual(delta, { h: 0, r: 0, q: 0, d: 0 }, sku);
  console.log(`PASS Journal reconciliation: ${rows.length} SKU, chênh H/R/Q/D = 0/0/0/0 từng SKU.`);
}
