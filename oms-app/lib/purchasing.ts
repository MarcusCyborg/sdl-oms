import type { Pool, PoolClient } from 'pg';
import { OmsBusinessError, assertUuid, nextDocumentCode, resolveActorUserId, withTransaction, type TransactionOptions } from './oms-common.ts';
import { unitLabel } from './format.ts';
import type { Role } from './roles';

export type PurchaseOrderLineInput = {
  productUnitId: string;
  inputQty: number;
};

export type PurchaseOrderInput = {
  supplierId: string;
  reason?: string | null;
  items: PurchaseOrderLineInput[];
};

export type GoodsReceiptLineInput = {
  poItemId: string;
  receivedUnitId: string;
  inputQty: number;
};

export type GoodsReceiptInput = {
  idempotencyKey?: string | null;
  note?: string | null;
  items: GoodsReceiptLineInput[];
};

function receiptLineKeys(lines: GoodsReceiptLineInput[]) {
  return lines.map(({ poItemId, receivedUnitId, inputQty }) =>
    JSON.stringify([poItemId.toLowerCase(), receivedUnitId.toLowerCase(), inputQty]),
  ).sort();
}

export type ReceiveGoodsResult = {
  ok: true;
  alreadyRecorded: boolean;
  poId: string;
  poCode: string;
  poStatus: string;
  receiptId: string;
  receiptCode: string;
};

function normalizePurchaseOrderInput(input: PurchaseOrderInput) {
  const supplierId = assertUuid(input.supplierId, 'Nhà cung cấp');
  const reason = input.reason?.trim() || null;
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new OmsBusinessError('INVALID_INPUT', 'Đơn mua cần ít nhất một dòng sản phẩm.');
  }
  const items = input.items.map((item, idx) => {
    const productUnitId = assertUuid(item.productUnitId, `Quy cách dòng ${idx + 1}`);
    const inputQty = Number(item.inputQty);
    if (!Number.isSafeInteger(inputQty) || inputQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Số lượng đặt ở dòng ${idx + 1} phải là số nguyên dương.`);
    }
    return { productUnitId, inputQty };
  });
  return { supplierId, reason, items };
}

type PreparedPoLine = {
  productUnitId: string;
  baseQtyPerUnitSnapshot: number;
  inputQty: number;
  orderedBaseQty: number;
};

async function preparePoLines(
  client: PoolClient,
  supplierId: string,
  items: Array<{ productUnitId: string; inputQty: number }>,
): Promise<PreparedPoLine[]> {
  const { rowCount: supplierExists } = await client.query('SELECT 1 FROM suppliers WHERE id = $1', [supplierId]);
  if (!supplierExists) throw new OmsBusinessError('INVALID_INPUT', 'Nhà cung cấp không tồn tại.');

  const unitIds = [...new Set(items.map(i => i.productUnitId))];
  const { rows: units } = await client.query<{
    id: string;
    base_qty_per_unit: number;
  }>(
    `SELECT pu.id, pu.base_qty_per_unit
     FROM product_units pu
     JOIN products p ON p.id = pu.product_id
     WHERE pu.id = ANY($1::uuid[]) AND p.is_active = true`,
    [unitIds],
  );
  const unitMap = new Map(units.map(u => [u.id, u]));

  return items.map((item, idx) => {
    const unit = unitMap.get(item.productUnitId);
    if (!unit) throw new OmsBusinessError('INVALID_INPUT', `Quy cách đặt ở dòng ${idx + 1} không tồn tại hoặc đã ngừng bán.`);
    const orderedBaseQty = item.inputQty * unit.base_qty_per_unit;
    if (!Number.isSafeInteger(orderedBaseQty) || orderedBaseQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Số lượng quy đổi ở dòng ${idx + 1} không hợp lệ.`);
    }
    return {
      productUnitId: item.productUnitId,
      baseQtyPerUnitSnapshot: unit.base_qty_per_unit,
      inputQty: item.inputQty,
      orderedBaseQty,
    };
  });
}

export async function createPurchaseOrder(pool: Pool, actorRole: Role, rawInput: PurchaseOrderInput, txOptions?: TransactionOptions) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được lập đề nghị mua hàng (PO).');
  }
  const input = normalizePurchaseOrderInput(rawInput);

  return withTransaction(pool, async (client) => {
    const warehouseUserId = await resolveActorUserId(client, 'WAREHOUSE');
    const prepared = await preparePoLines(client, input.supplierId, input.items);
    const poCode = await nextDocumentCode(client, 'PO');

    const { rows: [po] } = await client.query<{ id: string; po_code: string }>(
      `INSERT INTO purchase_orders (po_code, supplier_id, created_by, status, reason)
       VALUES ($1, $2, $3, 'DRAFT', $4)
       RETURNING id, po_code`,
      [poCode, input.supplierId, warehouseUserId, input.reason],
    );

    for (const line of prepared) {
      await client.query(
        `INSERT INTO purchase_order_items (purchase_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, ordered_base_qty)
         VALUES ($1, $2, $3, $4, $5)`,
        [po.id, line.productUnitId, line.baseQtyPerUnitSnapshot, line.inputQty, line.orderedBaseQty],
      );
    }

    return { poId: po.id, poCode: po.po_code };
  }, txOptions);
}

export async function updatePurchaseOrderDraft(
  pool: Pool,
  actorRole: Role,
  poId: string,
  rawInput: PurchaseOrderInput,
  txOptions?: TransactionOptions,
) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được sửa đề nghị mua hàng.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');
  const input = normalizePurchaseOrderInput(rawInput);

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      approved_by: string | null;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, approved_by, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');
    if (po.status !== 'DRAFT' || po.approved_by !== null || po.sent_at !== null) {
      throw new OmsBusinessError('INVALID_STATUS', 'Đơn mua đã trình, đã duyệt hoặc đang mở không được sửa dòng.');
    }

    const prepared = await preparePoLines(client, input.supplierId, input.items);
    await client.query(
      'UPDATE purchase_orders SET supplier_id = $2, reason = $3 WHERE id = $1',
      [po.id, input.supplierId, input.reason],
    );
    await client.query('DELETE FROM purchase_order_items WHERE purchase_order_id = $1', [po.id]);
    for (const line of prepared) {
      await client.query(
        `INSERT INTO purchase_order_items (purchase_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, ordered_base_qty)
         VALUES ($1, $2, $3, $4, $5)`,
        [po.id, line.productUnitId, line.baseQtyPerUnitSnapshot, line.inputQty, line.orderedBaseQty],
      );
    }

    return { poId: po.id, poCode: po.po_code };
  }, txOptions);
}

export async function submitPurchaseOrder(pool: Pool, actorRole: Role, poId: string, txOptions?: TransactionOptions) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được trình duyệt đơn mua.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      approved_by: string | null;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, approved_by, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');
    if (po.status !== 'DRAFT' || po.approved_by !== null || po.sent_at !== null) {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ đơn mua ở trạng thái Nháp mới được trình duyệt.');
    }

    const { rows: [{ cnt }] } = await client.query<{ cnt: number }>(
      'SELECT count(*)::int AS cnt FROM purchase_order_items WHERE purchase_order_id = $1',
      [po.id],
    );
    if (cnt === 0) {
      throw new OmsBusinessError('INVALID_INPUT', 'Đơn mua chưa có dòng sản phẩm để trình duyệt.');
    }

    await client.query("UPDATE purchase_orders SET status = 'PENDING_APPROVAL', review_note = NULL WHERE id = $1", [po.id]);
    return { ok: true as const, poId: po.id, poCode: po.po_code };
  }, txOptions);
}

export async function returnPurchaseOrderForRevision(
  pool: Pool,
  actorRole: Role,
  poId: string,
  reviewNote?: string | null,
  txOptions?: TransactionOptions,
) {
  if (actorRole !== 'MANAGER') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Admin/Manager mới được trả sửa đơn mua.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');
  const note = reviewNote?.trim() || 'Quản lý yêu cầu chỉnh sửa lại đề nghị mua.';

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      approved_by: string | null;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, approved_by, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');
    if (po.status !== 'PENDING_APPROVAL' || po.approved_by !== null || po.sent_at !== null) {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ đơn mua đang chờ duyệt trước khi phê duyệt mới được trả sửa về Nháp.');
    }

    await client.query(
      "UPDATE purchase_orders SET status = 'DRAFT', review_note = $2 WHERE id = $1",
      [po.id, note],
    );
    return { ok: true as const, poId: po.id, poCode: po.po_code };
  }, txOptions);
}

export async function approvePurchaseOrder(
  pool: Pool,
  actorRole: Role,
  poId: string,
  reviewNote?: string | null,
  txOptions?: TransactionOptions,
) {
  if (actorRole !== 'MANAGER') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Admin/Manager mới được duyệt đơn mua.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');
  const note = reviewNote?.trim() || null;

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      approved_by: string | null;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, approved_by, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');

    if (po.status === 'PENDING_APPROVAL' && po.approved_by !== null && po.sent_at === null) {
      return { ok: true as const, alreadyApproved: true, poId: po.id, poCode: po.po_code };
    }
    if (po.status !== 'PENDING_APPROVAL' || po.sent_at !== null) {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ đơn mua đang chờ duyệt mới có thể phê duyệt.');
    }

    const managerUserId = await resolveActorUserId(client, 'MANAGER');
    // Keep status PENDING_APPROVAL and sent_at NULL so incoming remains 0 until Warehouse confirms sent to supplier.
    await client.query(
      `UPDATE purchase_orders
       SET approved_by = $2, approved_at = now(), review_note = COALESCE($3, review_note)
       WHERE id = $1`,
      [po.id, managerUserId, note],
    );

    return { ok: true as const, alreadyApproved: false, poId: po.id, poCode: po.po_code };
  }, txOptions);
}

export async function sendPurchaseOrder(pool: Pool, actorRole: Role, poId: string, txOptions?: TransactionOptions) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được xác nhận đã gửi PO cho nhà cung cấp.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      approved_by: string | null;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, approved_by, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');

    if (po.status === 'OPEN' && po.sent_at !== null) {
      return { ok: true as const, alreadySent: true, poId: po.id, poCode: po.po_code };
    }
    if (po.status !== 'PENDING_APPROVAL' || !po.approved_by) {
      throw new OmsBusinessError('INVALID_STATUS', 'Đơn mua phải được Quản lý duyệt trước khi xác nhận gửi nhà cung cấp.');
    }

    await client.query(
      "UPDATE purchase_orders SET status = 'OPEN', sent_at = now() WHERE id = $1",
      [po.id],
    );

    return { ok: true as const, alreadySent: false, poId: po.id, poCode: po.po_code };
  }, txOptions);
}

export async function receiveGoodsReceipt(
  pool: Pool,
  actorRole: Role,
  poId: string,
  rawInput: GoodsReceiptInput,
  txOptions?: TransactionOptions,
): Promise<ReceiveGoodsResult> {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được ghi nhận phiếu nhập kho.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');
  const idempotencyKey = rawInput.idempotencyKey?.trim() || null;
  const note = rawInput.note?.trim() || null;

  if (!Array.isArray(rawInput.items) || rawInput.items.length === 0) {
    throw new OmsBusinessError('INVALID_INPUT', 'Vui lòng nhập số lượng thực nhận cho ít nhất một dòng hàng.');
  }
  const lines = rawInput.items.map((item, idx) => {
    const poItemId = assertUuid(item.poItemId, `Dòng PO thứ ${idx + 1}`).toLowerCase();
    const receivedUnitId = assertUuid(item.receivedUnitId, `Đơn vị nhận dòng ${idx + 1}`).toLowerCase();
    const inputQty = Number(item.inputQty);
    if (!Number.isSafeInteger(inputQty) || inputQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Số thực nhận ở dòng ${idx + 1} phải là số nguyên dương.`);
    }
    return { poItemId, receivedUnitId, inputQty };
  });

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');

    // Check idempotency after acquiring PO lock so retries after a receipt that closed the PO still return the recorded receipt.
    if (idempotencyKey) {
      const { rows: [existing] } = await client.query<{
        id: string;
        receipt_code: string;
        purchase_order_id: string;
        note: string | null;
      }>(
        'SELECT id, receipt_code, purchase_order_id, note FROM goods_receipts WHERE idempotency_key = $1',
        [idempotencyKey],
      );
      if (existing) {
        if (existing.purchase_order_id !== po.id) {
          throw new OmsBusinessError('INVALID_INPUT', 'Mã lần nhận đã gắn với đơn mua khác.');
        }
        const { rows: recordedLines } = await client.query<GoodsReceiptLineInput>(
          `SELECT po_item_id AS "poItemId", received_unit_id AS "receivedUnitId", input_qty AS "inputQty"
           FROM goods_receipt_items WHERE goods_receipt_id = $1`,
          [existing.id],
        );
        const recordedKeys = receiptLineKeys(recordedLines);
        const submittedKeys = receiptLineKeys(lines);
        if (existing.note !== note || recordedKeys.length !== submittedKeys.length ||
            recordedKeys.some((key, i) => key !== submittedKeys[i])) {
          throw new OmsBusinessError(
            'RECEIPT_REPLAY_CONFLICT',
            `Mã lần nhận đã dùng cho phiếu ${existing.receipt_code} với nội dung khác. Tải lại đơn mua trước khi ghi đợt mới.`,
          );
        }
        return {
          ok: true,
          alreadyRecorded: true,
          poId: po.id,
          poCode: po.po_code,
          poStatus: po.status,
          receiptId: existing.id,
          receiptCode: existing.receipt_code,
        };
      }
    }

    if (!po.sent_at || (po.status !== 'OPEN' && po.status !== 'PARTIALLY_RECEIVED')) {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ được nhận hàng cho đơn mua đã gửi nhà cung cấp và còn mở.');
    }

    const { rows: poLines } = await client.query<{
      id: string;
      product_id: string;
      sku: string;
      base_unit: string;
      ordered_base_qty: number;
      already_received: number;
    }>(
      `SELECT poi.id, orig_pu.product_id, p.sku, p.base_unit, poi.ordered_base_qty,
         COALESCE((SELECT SUM(gri.received_base_qty)::integer FROM goods_receipt_items gri WHERE gri.po_item_id = poi.id), 0) AS already_received
       FROM purchase_order_items poi
       JOIN product_units orig_pu ON orig_pu.id = poi.product_unit_id
       JOIN products p ON p.id = orig_pu.product_id
       WHERE poi.purchase_order_id = $1
       ORDER BY orig_pu.product_id ASC, poi.id ASC
       FOR UPDATE OF poi`,
      [po.id],
    );
    const poLineMap = new Map(poLines.map(l => [l.id, l]));

    const unitIds = [...new Set(lines.map(l => l.receivedUnitId))];
    const { rows: units } = await client.query<{
      id: string;
      product_id: string;
      base_qty_per_unit: number;
    }>(
      'SELECT id, product_id, base_qty_per_unit FROM product_units WHERE id = ANY($1::uuid[])',
      [unitIds],
    );
    const unitMap = new Map(units.map(u => [u.id, u]));

    const addedByPoItem = new Map<string, number>();
    const addedByProduct = new Map<string, number>();
    const resolvedLines: Array<{
      poItemId: string;
      productId: string;
      receivedUnitId: string;
      factor: number;
      inputQty: number;
      receivedBaseQty: number;
    }> = [];

    for (const line of lines) {
      const poLine = poLineMap.get(line.poItemId);
      if (!poLine) {
        throw new OmsBusinessError('INVALID_PO_LINE', 'Dòng đặt hàng không thuộc đơn mua đang ghi nhận.');
      }
      const receivedUnit = unitMap.get(line.receivedUnitId);
      if (!receivedUnit) {
        throw new OmsBusinessError('INVALID_UNIT', 'Đơn vị thực nhận không tồn tại.');
      }
      if (receivedUnit.product_id !== poLine.product_id) {
        throw new OmsBusinessError('SKU_MISMATCH', `Đơn vị thực nhận cho ${poLine.sku} không thuộc cùng SKU với dòng đặt.`);
      }
      const receivedBaseQty = line.inputQty * receivedUnit.base_qty_per_unit;
      if (!Number.isSafeInteger(receivedBaseQty) || receivedBaseQty <= 0) {
        throw new OmsBusinessError('INVALID_INPUT', 'Số lượng quy đổi thực nhận không hợp lệ.');
      }

      addedByPoItem.set(poLine.id, (addedByPoItem.get(poLine.id) ?? 0) + receivedBaseQty);
      addedByProduct.set(poLine.product_id, (addedByProduct.get(poLine.product_id) ?? 0) + receivedBaseQty);
      resolvedLines.push({
        poItemId: poLine.id,
        productId: poLine.product_id,
        receivedUnitId: receivedUnit.id,
        factor: receivedUnit.base_qty_per_unit,
        inputQty: line.inputQty,
        receivedBaseQty,
      });
    }

    for (const [poItemId, addedQty] of addedByPoItem.entries()) {
      const poLine = poLineMap.get(poItemId)!;
      const remaining = poLine.ordered_base_qty - poLine.already_received;
      if (addedQty > remaining) {
        const unit = unitLabel(poLine.base_unit);
        throw new OmsBusinessError(
          'OVER_RECEIPT',
          `Tổng nhận của ${poLine.sku} (${addedQty} ${unit}) vượt quá phần còn lại (${remaining} ${unit}).`,
        );
      }
    }

    const productIds = [...addedByProduct.keys()].sort();
    const { rows: balances } = await client.query<{ product_id: string }>(
      `SELECT product_id
       FROM inventory_balances
       WHERE product_id = ANY($1::uuid[])
       ORDER BY product_id ASC
       FOR UPDATE`,
      [productIds],
    );
    if (balances.length !== productIds.length) {
      throw new OmsBusinessError('INVALID_INPUT', 'Thiếu bản ghi số dư tồn kho cho SKU cần nhập.');
    }

    const warehouseUserId = await resolveActorUserId(client, 'WAREHOUSE');
    const receiptCode = await nextDocumentCode(client, 'GR');
    const { rows: [receipt] } = await client.query<{ id: string; receipt_code: string; received_at: Date }>(
      `INSERT INTO goods_receipts (receipt_code, purchase_order_id, received_by, note, idempotency_key)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, receipt_code, received_at`,
      [receiptCode, po.id, warehouseUserId, note, idempotencyKey],
    );

    for (const line of resolvedLines) {
      await client.query(
        `INSERT INTO goods_receipt_items (goods_receipt_id, po_item_id, received_unit_id, base_qty_per_unit_snapshot, input_qty, received_base_qty)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [receipt.id, line.poItemId, line.receivedUnitId, line.factor, line.inputQty, line.receivedBaseQty],
      );
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
         VALUES ($1, 'STOCK_IN', $2, 'ON_HAND', 'GOODS_RECEIPT', $3, $4, $5)`,
        [line.productId, line.receivedBaseQty, receipt.id, warehouseUserId, receipt.received_at],
      );
    }

    for (const productId of productIds) {
      const addedQty = addedByProduct.get(productId)!;
      await client.query(
        'UPDATE inventory_balances SET on_hand_qty = on_hand_qty + $2, updated_at = $3 WHERE product_id = $1',
        [productId, addedQty, receipt.received_at],
      );
    }

    const allLinesCompleted = poLines.every(
      l => l.already_received + (addedByPoItem.get(l.id) ?? 0) === l.ordered_base_qty,
    );
    const nextStatus = allLinesCompleted ? 'CLOSED' : 'PARTIALLY_RECEIVED';
    if (allLinesCompleted) {
      await client.query(
        "UPDATE purchase_orders SET status = 'CLOSED', closed_at = $2 WHERE id = $1",
        [po.id, receipt.received_at],
      );
    } else {
      await client.query(
        "UPDATE purchase_orders SET status = 'PARTIALLY_RECEIVED' WHERE id = $1",
        [po.id],
      );
    }

    return {
      ok: true,
      alreadyRecorded: false,
      poId: po.id,
      poCode: po.po_code,
      poStatus: nextStatus,
      receiptId: receipt.id,
      receiptCode: receipt.receipt_code,
    };
  }, txOptions);
}

export async function closePurchaseOrderEarly(pool: Pool, actorRole: Role, poId: string, txOptions?: TransactionOptions) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được đóng sớm đơn mua.');
  }
  const id = assertUuid(poId, 'Mã đơn mua');

  return withTransaction(pool, async (client) => {
    const { rows: [po] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      sent_at: Date | null;
    }>(
      'SELECT id, po_code, status, sent_at FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!po) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn mua.');

    if (po.status === 'CLOSED') {
      return { ok: true as const, alreadyClosed: true, poId: po.id, poCode: po.po_code };
    }
    if (!po.sent_at || (po.status !== 'OPEN' && po.status !== 'PARTIALLY_RECEIVED')) {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ đơn mua đã gửi nhà cung cấp và còn mở mới được đóng sớm.');
    }

    await client.query(
      'SELECT id FROM purchase_order_items WHERE purchase_order_id = $1 ORDER BY id ASC FOR UPDATE',
      [po.id],
    );

    await client.query(
      "UPDATE purchase_orders SET status = 'CLOSED', closed_at = now() WHERE id = $1",
      [po.id],
    );

    return { ok: true as const, alreadyClosed: false, poId: po.id, poCode: po.po_code };
  }, txOptions);
}
