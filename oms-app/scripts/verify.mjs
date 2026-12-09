import assert from 'node:assert/strict';
import { connect } from './connect.mjs';

const client = await connect();
try {
  const { rows: [db] } = await client.query('SELECT current_database() AS database, version() AS engine');
  const { rows: [state] } = await client.query(`SELECT
    (SELECT count(*)::int FROM schema_migrations WHERE version = '001') AS migration,
    (SELECT count(*)::int FROM demo_seed_versions WHERE version = 'v0-opening-001') AS seed,
    (SELECT array_agg(role ORDER BY role) FROM users) AS roles,
    (SELECT count(*)::int FROM goods_receipts WHERE receipt_code = 'GR-OPEN-S') AS receipts,
    (SELECT count(*)::int FROM goods_receipt_items item JOIN goods_receipts gr ON gr.id = item.goods_receipt_id WHERE gr.receipt_code = 'GR-OPEN-S') AS receipt_lines,
    (SELECT count(*)::int FROM purchase_orders WHERE po_code = 'PO-OPEN-S' AND status = 'CLOSED' AND sent_at IS NOT NULL AND closed_at IS NOT NULL) AS closed_pos,
    (SELECT count(*)::int FROM stock_movements m WHERE m.product_id = p.id) AS journal_rows,
    (SELECT count(*)::int FROM stock_movements m JOIN goods_receipts gr ON gr.id = m.ref_id
      JOIN goods_receipt_items r ON r.goods_receipt_id = gr.id JOIN purchase_order_items i ON i.id = r.po_item_id
      JOIN purchase_orders po ON po.id = gr.purchase_order_id AND po.id = i.purchase_order_id
      JOIN product_units pu ON pu.id = i.product_unit_id AND pu.id = r.received_unit_id AND pu.product_id = p.id
      WHERE m.product_id = p.id AND gr.receipt_code = 'GR-OPEN-S' AND po.po_code = 'PO-OPEN-S'
      AND i.ordered_base_qty = 10 AND r.received_base_qty = 10 AND pu.base_qty_per_unit = 1
      AND m.ref_type = 'GOODS_RECEIPT' AND m.movement_type = 'STOCK_IN' AND m.balance_bucket = 'ON_HAND' AND m.qty_delta = 10) AS opening_movements,
    b.on_hand_qty AS h, b.reserved_qty AS r, b.quarantine_qty AS q, b.returned_damaged_qty AS d,
    b.on_hand_qty - b.quarantine_qty - b.reserved_qty AS available,
    (SELECT COALESCE(SUM(GREATEST(i.ordered_base_qty - COALESCE(received.qty,0), 0)), 0)::int
      FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.purchase_order_id
      JOIN product_units pu ON pu.id = i.product_unit_id
      LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = i.id) received ON true
      WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN','PARTIALLY_RECEIVED')) AS incoming
    FROM products p JOIN inventory_balances b ON b.product_id = p.id WHERE p.sku = 'S-NUOC' AND p.base_unit = 'BOTTLE'`);
  assert.deepEqual(state, { migration: 1, seed: 1, roles: ['MANAGER','SALES','WAREHOUSE'], receipts: 1, receipt_lines: 1,
    closed_pos: 1, journal_rows: 1, opening_movements: 1, h: 10, r: 0, q: 0, d: 0, available: 10, incoming: 0 });
  console.log(JSON.stringify({ ...db, ...state }, null, 2));
} finally {
  await client.end();
}
