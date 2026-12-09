// Caller owns the transaction. V0 receives the remainder of a single-line PO in full.
export async function receiveOpeningStock(client, { poId, poItemId, unitId, receiverId, receiptCode, inputQty }) {
  const { rows: [order] } = await client.query('SELECT status, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE', [poId]);
  if (!order?.sent_at || order.status !== 'OPEN') throw new Error('PO phải được gửi và còn mở.');
  const { rows: [line] } = await client.query(`SELECT ordered.ordered_base_qty, received.product_id,
      received.base_qty_per_unit, COALESCE((SELECT SUM(received_base_qty)::integer FROM goods_receipt_items WHERE po_item_id = ordered.id), 0) AS already_received
    FROM purchase_order_items ordered
    JOIN product_units original ON original.id = ordered.product_unit_id
    JOIN product_units received ON received.id = $3 AND received.product_id = original.product_id
    WHERE ordered.id = $1 AND ordered.purchase_order_id = $2
    FOR UPDATE OF ordered`, [poItemId, poId, unitId]);
  if (!line) throw new Error('Dòng nhập phải cùng PO và SKU với dòng đã đặt.');
  const baseQty = inputQty * line.base_qty_per_unit;
  const { rows: [count] } = await client.query('SELECT count(*)::integer AS lines FROM purchase_order_items WHERE purchase_order_id = $1', [poId]);
  if (!Number.isSafeInteger(baseQty) || inputQty <= 0 || baseQty !== line.ordered_base_qty - line.already_received || count.lines !== 1) {
    throw new Error('Phiếu đầu kỳ phải nhận đủ lượng còn lại của PO một dòng.');
  }
  const { rows: [receipt] } = await client.query(`INSERT INTO goods_receipts (receipt_code, purchase_order_id, received_by, note)
    VALUES ($1, $2, $3, 'Ghi nhận hàng đầu kỳ cho dữ liệu demo.') RETURNING id, received_at`, [receiptCode, poId, receiverId]);
  await client.query(`INSERT INTO goods_receipt_items (goods_receipt_id, po_item_id, received_unit_id, base_qty_per_unit_snapshot, input_qty, received_base_qty)
    VALUES ($1,$2,$3,$4,$5,$6)`, [receipt.id, poItemId, unitId, line.base_qty_per_unit, inputQty, baseQty]);
  await client.query(`INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
    VALUES ($1,'STOCK_IN',$2,'ON_HAND','GOODS_RECEIPT',$3,$4,$5)`, [line.product_id, baseQty, receipt.id, receiverId, receipt.received_at]);
  const updated = await client.query('UPDATE inventory_balances SET on_hand_qty = on_hand_qty + $2, updated_at = $3 WHERE product_id = $1', [line.product_id, baseQty, receipt.received_at]);
  if (updated.rowCount !== 1) throw new Error('SKU chưa có số dư ban đầu.');
  await client.query("UPDATE purchase_orders SET status = 'CLOSED', closed_at = $2 WHERE id = $1", [poId, receipt.received_at]);
}
