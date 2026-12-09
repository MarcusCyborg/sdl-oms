import type { Pool, PoolClient } from 'pg';
import {
  OmsBusinessError,
  acquireSharedDemoLockAndCheckEpoch,
  assertUuid,
  nextDocumentCode,
  resolveActorUserId,
  withTransaction,
  type TransactionOptions,
} from './oms-common.ts';
import { unitLabel } from './format.ts';
import type { Role } from './roles';

export type SalesReturnLineInput = {
  shipmentItemId: string;
  sellableBaseQty: number;
  damagedBaseQty: number;
  reason?: string | null;
};

export type SalesReturnInput = {
  idempotencyKey?: string | null;
  note?: string | null;
  items: SalesReturnLineInput[];
};

export type CreateSalesReturnResult = {
  ok: true;
  alreadyRecorded: boolean;
  returnId: string;
  returnCode: string;
  shipmentId: string;
  shipmentCode: string;
  orderId: string;
  orderCode: string;
};

export type WriteOffReturnResult = {
  ok: true;
  alreadyWrittenOff: boolean;
  returnId: string;
  returnCode: string;
  settledByProduct: Array<{ productId: string; sku: string; qtyBase: number }>;
};

export type DamageRecordInput = {
  productId: string;
  qtyBase: number;
  reason: string;
  idempotencyKey?: string | null;
};

export type ReleasedOrderLine = {
  salesOrderId: string;
  orderCode: string;
  orderStatus: string;
  salesOrderItemId: string;
  releasedQty: number;
  remainingReservedQty: number;
  orderedBaseQty: number;
  shortageQty: number;
};

export type CreateDamageResult = {
  ok: true;
  alreadyRecorded: boolean;
  damageId: string;
  damageCode: string;
  productId: string;
  sku: string;
  qtyBase: number;
  totalReleasedQty: number;
  releasedLines: ReleasedOrderLine[];
};

export type WriteOffDamageResult = {
  ok: true;
  alreadyWrittenOff: boolean;
  damageId: string;
  damageCode: string;
  productId: string;
  sku: string;
  qtyBase: number;
};

export type ReplenishOrderResult = {
  ok: true;
  alreadySatisfied: boolean;
  orderId: string;
  orderCode: string;
  reservedTotalAdded: number;
  addedByLine: Array<{ salesOrderItemId: string; productId: string; sku: string; addedQty: number }>;
  remainingShortages: Array<{ salesOrderItemId: string; sku: string; shortageQty: number }>;
};

function returnLineKeys(lines: SalesReturnLineInput[]) {
  return lines
    .map(l => JSON.stringify([l.shipmentItemId.toLowerCase(), l.sellableBaseQty, l.damagedBaseQty, l.reason?.trim() || null]))
    .sort();
}

function normalizeReturnInput(rawInput: SalesReturnInput) {
  const idempotencyKey = rawInput.idempotencyKey?.trim() || null;
  const note = rawInput.note?.trim() || null;
  if (!Array.isArray(rawInput.items) || rawInput.items.length === 0) {
    throw new OmsBusinessError('INVALID_INPUT', 'Phiếu trả hàng cần ít nhất một đơn vị thực nhận.');
  }

  let totalReceived = 0;
  const items = rawInput.items.map((item, idx) => {
    const shipmentItemId = assertUuid(item.shipmentItemId, `Dòng phiếu xuất thứ ${idx + 1}`).toLowerCase();
    const sellableBaseQty = Number(item.sellableBaseQty);
    const damagedBaseQty = Number(item.damagedBaseQty);
    if (!Number.isSafeInteger(sellableBaseQty) || sellableBaseQty < 0 || !Number.isSafeInteger(damagedBaseQty) || damagedBaseQty < 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Số lượng tốt và hỏng ở dòng ${idx + 1} phải là số nguyên không âm.`);
    }
    if (sellableBaseQty + damagedBaseQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Dòng ${idx + 1} phải có tổng lượng thực nhận dương.`);
    }
    totalReceived += sellableBaseQty + damagedBaseQty;
    return {
      shipmentItemId,
      sellableBaseQty,
      damagedBaseQty,
      reason: item.reason?.trim() || null,
    };
  });

  if (totalReceived <= 0) {
    throw new OmsBusinessError('INVALID_INPUT', 'Phiếu trả hàng cần ít nhất một đơn vị thực nhận.');
  }

  return { idempotencyKey, note, items };
}

async function fetchReturnReplayLines(client: PoolClient, returnId: string) {
  const { rows } = await client.query<SalesReturnLineInput>(
    `SELECT shipment_item_id AS "shipmentItemId",
            sellable_base_qty AS "sellableBaseQty",
            damaged_base_qty AS "damagedBaseQty",
            reason
     FROM sales_return_items
     WHERE sales_return_id = $1`,
    [returnId],
  );
  return rows;
}

function sameReturnContent(
  existingNote: string | null,
  existingLines: SalesReturnLineInput[],
  submittedNote: string | null,
  submittedLines: SalesReturnLineInput[],
) {
  if ((existingNote ?? null) !== (submittedNote ?? null)) return false;
  const a = returnLineKeys(existingLines);
  const b = returnLineKeys(submittedLines);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Records a sales return against a single shipped/completed shipment (R1).
 * Sellable quantities increase ON_HAND (H); damaged quantities increase RETURNED_DAMAGED (D).
 * Invoice stays Issued and unchanged; order transitions to RETURNED.
 */
export async function createSalesReturn(
  pool: Pool,
  actorRole: Role,
  shipmentId: string,
  rawInput: SalesReturnInput,
  txOptions?: TransactionOptions,
): Promise<CreateSalesReturnResult> {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được ghi nhận trả hàng sau xuất.');
  }
  const targetShipmentId = assertUuid(shipmentId, 'Mã phiếu xuất');
  const input = normalizeReturnInput(rawInput);

  return withTransaction(pool, async (client) => {
    const { rows: [lookup] } = await client.query<{ id: string; sales_order_id: string }>(
      'SELECT id, sales_order_id FROM shipments WHERE id = $1',
      [targetShipmentId],
    );
    if (!lookup) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy phiếu xuất kho.');

    // Lock parent sales_order before shipment to match confirm/cancel/dispatch lock order.
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [lookup.sales_order_id],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán của phiếu xuất.');

    const { rows: [shipment] } = await client.query<{ id: string; shipment_code: string }>(
      'SELECT id, shipment_code FROM shipments WHERE id = $1 FOR UPDATE',
      [lookup.id],
    );
    if (!shipment) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy phiếu xuất kho.');

    if (input.idempotencyKey) {
      const { rows: [existingByKey] } = await client.query<{
        id: string;
        return_code: string;
        shipment_id: string;
        note: string | null;
      }>(
        'SELECT id, return_code, shipment_id, note FROM sales_returns WHERE idempotency_key = $1 FOR UPDATE',
        [input.idempotencyKey],
      );
      if (existingByKey) {
        if (existingByKey.shipment_id !== shipment.id) {
          throw new OmsBusinessError('INVALID_INPUT', 'Mã lần trả đã gắn với phiếu xuất khác.');
        }
        const recordedLines = await fetchReturnReplayLines(client, existingByKey.id);
        if (!sameReturnContent(existingByKey.note, recordedLines, input.note, input.items)) {
          throw new OmsBusinessError(
            'RETURN_REPLAY_CONFLICT',
            `Mã lần trả đã dùng cho phiếu ${existingByKey.return_code} với nội dung khác. Tải lại trang trước khi thao tác.`,
          );
        }
        return {
          ok: true,
          alreadyRecorded: true,
          returnId: existingByKey.id,
          returnCode: existingByKey.return_code,
          shipmentId: shipment.id,
          shipmentCode: shipment.shipment_code,
          orderId: order.id,
          orderCode: order.order_code,
        };
      }
    }

    const { rows: [existingForShipment] } = await client.query<{
      id: string;
      return_code: string;
      note: string | null;
    }>(
      'SELECT id, return_code, note FROM sales_returns WHERE shipment_id = $1 FOR UPDATE',
      [shipment.id],
    );
    if (existingForShipment) {
      const recordedLines = await fetchReturnReplayLines(client, existingForShipment.id);
      if (!sameReturnContent(existingForShipment.note, recordedLines, input.note, input.items)) {
        throw new OmsBusinessError(
          'RETURN_REPLAY_CONFLICT',
          `Phiếu xuất ${shipment.shipment_code} đã có phiếu trả ${existingForShipment.return_code} với nội dung khác; không thể ghi nhận nội dung mới.`,
        );
      }
      throw new OmsBusinessError(
        'RETURN_ALREADY_EXISTS',
        `Phiếu xuất ${shipment.shipment_code} đã được lập phiếu trả ${existingForShipment.return_code} trước đó.`,
      );
    }

    if (order.status !== 'SHIPPED' && order.status !== 'COMPLETED') {
      throw new OmsBusinessError(
        'INVALID_STATUS',
        'Chỉ được nhận trả hàng cho đơn đã bàn giao vận chuyển (Shipped) hoặc Hoàn tất (Completed).',
      );
    }

    const { rows: shippedLines } = await client.query<{
      id: string;
      sales_order_item_id: string;
      shipped_base_qty: number;
      product_id: string;
      sku: string;
      base_unit: string;
    }>(
      `SELECT si.id, si.sales_order_item_id, si.shipped_base_qty, pu.product_id, p.sku, p.base_unit
       FROM shipment_items si
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE si.shipment_id = $1
       ORDER BY pu.product_id ASC, si.id ASC
       FOR UPDATE OF si`,
      [shipment.id],
    );
    const shippedMap = new Map(shippedLines.map(l => [l.id.toLowerCase(), l]));

    const totalByShipmentItem = new Map<string, number>();
    const sellableByProduct = new Map<string, number>();
    const damagedByProduct = new Map<string, number>();
    const resolvedLines: Array<{
      shipmentItemId: string;
      productId: string;
      sellableBaseQty: number;
      damagedBaseQty: number;
      reason: string | null;
    }> = [];

    for (const line of input.items) {
      const shipped = shippedMap.get(line.shipmentItemId);
      if (!shipped) {
        throw new OmsBusinessError(
          'INVALID_SHIPMENT_LINE',
          'Dòng phiếu xuất được chọn không thuộc phiếu xuất đang xử lý.',
        );
      }
      const lineTotal = line.sellableBaseQty + line.damagedBaseQty;
      const accumulated = (totalByShipmentItem.get(shipped.id) ?? 0) + lineTotal;
      if (accumulated > shipped.shipped_base_qty) {
        const unit = unitLabel(shipped.base_unit);
        throw new OmsBusinessError(
          'OVER_RETURN',
          `Tổng trả tốt + hỏng của ${shipped.sku} (${accumulated} ${unit}) vượt quá lượng đã xuất (${shipped.shipped_base_qty} ${unit}).`,
        );
      }
      totalByShipmentItem.set(shipped.id, accumulated);
      if (line.sellableBaseQty > 0) {
        sellableByProduct.set(shipped.product_id, (sellableByProduct.get(shipped.product_id) ?? 0) + line.sellableBaseQty);
      }
      if (line.damagedBaseQty > 0) {
        damagedByProduct.set(shipped.product_id, (damagedByProduct.get(shipped.product_id) ?? 0) + line.damagedBaseQty);
      }
      resolvedLines.push({
        shipmentItemId: shipped.id,
        productId: shipped.product_id,
        sellableBaseQty: line.sellableBaseQty,
        damagedBaseQty: line.damagedBaseQty,
        reason: line.reason,
      });
    }

    const productIds = [...new Set([...sellableByProduct.keys(), ...damagedByProduct.keys()])].sort();
    const { rows: balances } = await client.query<{ product_id: string }>(
      `SELECT product_id
       FROM inventory_balances
       WHERE product_id = ANY($1::uuid[])
       ORDER BY product_id ASC
       FOR UPDATE`,
      [productIds],
    );
    if (balances.length !== productIds.length) {
      throw new OmsBusinessError('INVALID_INPUT', 'Thiếu bản ghi tồn kho cho SKU trả hàng.');
    }

    const warehouseUserId = await resolveActorUserId(client, 'WAREHOUSE');
    const returnCode = await nextDocumentCode(client, 'RET');
    const { rows: [salesReturn] } = await client.query<{ id: string; return_code: string; created_at: Date }>(
      `INSERT INTO sales_returns (return_code, shipment_id, processed_by, status, note, idempotency_key)
       VALUES ($1, $2, $3, 'PROCESSED', $4, $5)
       RETURNING id, return_code, created_at`,
      [returnCode, shipment.id, warehouseUserId, input.note, input.idempotencyKey],
    );

    for (const line of resolvedLines) {
      await client.query(
        `INSERT INTO sales_return_items (sales_return_id, shipment_item_id, sellable_base_qty, damaged_base_qty, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [salesReturn.id, line.shipmentItemId, line.sellableBaseQty, line.damagedBaseQty, line.reason],
      );
      if (line.sellableBaseQty > 0) {
        await client.query(
          `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
           VALUES ($1, 'RETURN_RESTOCK', $2, 'ON_HAND', 'SALES_RETURN', $3, $4, $5)`,
          [line.productId, line.sellableBaseQty, salesReturn.id, warehouseUserId, salesReturn.created_at],
        );
      }
      if (line.damagedBaseQty > 0) {
        await client.query(
          `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
           VALUES ($1, 'RETURN_DAMAGED', $2, 'RETURNED_DAMAGED', 'SALES_RETURN', $3, $4, $5)`,
          [line.productId, line.damagedBaseQty, salesReturn.id, warehouseUserId, salesReturn.created_at],
        );
      }
    }

    for (const productId of productIds) {
      const addH = sellableByProduct.get(productId) ?? 0;
      const addD = damagedByProduct.get(productId) ?? 0;
      await client.query(
        `UPDATE inventory_balances
         SET on_hand_qty = on_hand_qty + $2,
             returned_damaged_qty = returned_damaged_qty + $3,
             updated_at = $4
         WHERE product_id = $1`,
        [productId, addH, addD, salesReturn.created_at],
      );
    }

    await client.query("UPDATE sales_orders SET status = 'RETURNED' WHERE id = $1", [order.id]);

    return {
      ok: true,
      alreadyRecorded: false,
      returnId: salesReturn.id,
      returnCode: salesReturn.return_code,
      shipmentId: shipment.id,
      shipmentCode: shipment.shipment_code,
      orderId: order.id,
      orderCode: order.order_code,
    };
  }, txOptions);
}

/**
 * Manager one-time settlement of damaged returned items for a single sales_return (R2).
 * Only reduces RETURNED_DAMAGED (D) by the damaged amount belonging to this specific return.
 */
export async function writeOffSalesReturnDamaged(
  pool: Pool,
  actorRole: Role,
  returnId: string,
  note?: string | null,
  txOptions?: TransactionOptions,
): Promise<WriteOffReturnResult> {
  if (actorRole !== 'MANAGER') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Admin/Manager mới được duyệt hủy hàng hoàn hỏng.');
  }
  const id = assertUuid(returnId, 'Mã phiếu trả');
  const writeOffNote = note?.trim() || null;

  return withTransaction(pool, async (client) => {
    const { rows: [sr] } = await client.query<{
      id: string;
      return_code: string;
      damaged_written_off_at: Date | null;
    }>(
      'SELECT id, return_code, damaged_written_off_at FROM sales_returns WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!sr) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy phiếu trả hàng.');

    if (sr.damaged_written_off_at !== null) {
      return {
        ok: true,
        alreadyWrittenOff: true,
        returnId: sr.id,
        returnCode: sr.return_code,
        settledByProduct: [],
      };
    }

    const { rows: skuTotals } = await client.query<{
      product_id: string;
      sku: string;
      base_unit: string;
      damaged_qty: number;
      already_written_off: number;
    }>(
      `SELECT pu.product_id, p.sku, p.base_unit,
         SUM(sri.damaged_base_qty)::integer AS damaged_qty,
         COALESCE((
           SELECT SUM(-m.qty_delta)::integer
           FROM stock_movements m
           WHERE m.ref_type = 'SALES_RETURN'
             AND m.ref_id = $1
             AND m.product_id = pu.product_id
             AND m.movement_type = 'WRITE_OFF'
             AND m.balance_bucket = 'RETURNED_DAMAGED'
         ), 0) AS already_written_off
       FROM sales_return_items sri
       JOIN shipment_items si ON si.id = sri.shipment_item_id
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE sri.sales_return_id = $1 AND sri.damaged_base_qty > 0
       GROUP BY pu.product_id, p.sku, p.base_unit
       ORDER BY pu.product_id ASC`,
      [sr.id],
    );

    const toSettle = skuTotals
      .map(r => ({ ...r, remaining: r.damaged_qty - r.already_written_off }))
      .filter(r => r.remaining > 0);
    if (toSettle.length === 0) {
      throw new OmsBusinessError('INVALID_STATUS', 'Phiếu trả này không có hàng hoàn hỏng còn lại cần tất toán.');
    }

    const productIds = toSettle.map(r => r.product_id);
    const { rows: balances } = await client.query<{
      product_id: string;
      returned_damaged_qty: number;
    }>(
      `SELECT product_id, returned_damaged_qty
       FROM inventory_balances
       WHERE product_id = ANY($1::uuid[])
       ORDER BY product_id ASC
       FOR UPDATE`,
      [productIds],
    );
    const balanceMap = new Map(balances.map(b => [b.product_id, b]));

    for (const row of toSettle) {
      const bal = balanceMap.get(row.product_id);
      if (!bal || bal.returned_damaged_qty < row.remaining) {
        throw new OmsBusinessError(
          'INSUFFICIENT_DAMAGED_RETURN',
          `Số dư hoàn hỏng của ${row.sku} không đủ để tất toán ${row.remaining} ${unitLabel(row.base_unit)}.`,
        );
      }
    }

    const managerUserId = await resolveActorUserId(client, 'MANAGER');
    const { rows: [settled] } = await client.query<{ damaged_written_off_at: Date }>(
      `UPDATE sales_returns
       SET damaged_written_off_by = $2,
           damaged_written_off_at = now(),
           damaged_write_off_note = COALESCE($3, damaged_write_off_note)
       WHERE id = $1
       RETURNING damaged_written_off_at`,
      [sr.id, managerUserId, writeOffNote],
    );

    const settledByProduct: WriteOffReturnResult['settledByProduct'] = [];
    for (const row of toSettle) {
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
         VALUES ($1, 'WRITE_OFF', $2, 'RETURNED_DAMAGED', 'SALES_RETURN', $3, $4, $5)`,
        [row.product_id, -row.remaining, sr.id, managerUserId, settled.damaged_written_off_at],
      );
      await client.query(
        `UPDATE inventory_balances
         SET returned_damaged_qty = returned_damaged_qty - $2, updated_at = $3
         WHERE product_id = $1`,
        [row.product_id, row.remaining, settled.damaged_written_off_at],
      );
      settledByProduct.push({ productId: row.product_id, sku: row.sku, qtyBase: row.remaining });
    }

    return {
      ok: true,
      alreadyWrittenOff: false,
      returnId: sr.id,
      returnCode: sr.return_code,
      settledByProduct,
    };
  }, txOptions);
}

const MAX_QUARANTINE_ATTEMPTS = 8;

/**
 * Quarantines damaged stock inside the main warehouse (X3).
 * Locks active CONFIRMED/PACKING orders for the SKU in deterministic ID order BEFORE locking
 * inventory_balances, retrying if a new order confirmed concurrently while locks were awaited.
 * Releases only the minimal excess max(0, R + Q_new - H), latest-confirmed orders first.
 */
export async function createDamageRecord(
  pool: Pool,
  actorRole: Role,
  rawInput: DamageRecordInput,
  txOptions?: TransactionOptions,
): Promise<CreateDamageResult> {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được báo hỏng và cách ly hàng.');
  }
  const productId = assertUuid(rawInput.productId, 'Mã SKU');
  const qtyBase = Number(rawInput.qtyBase);
  if (!Number.isSafeInteger(qtyBase) || qtyBase <= 0) {
    throw new OmsBusinessError('INVALID_INPUT', 'Số lượng cách ly phải là số nguyên dương.');
  }
  const reason = rawInput.reason?.trim();
  if (!reason) {
    throw new OmsBusinessError('INVALID_INPUT', 'Vui lòng nhập lý do hàng hỏng.');
  }
  const idempotencyKey = rawInput.idempotencyKey?.trim() || null;

  for (let attempt = 1; attempt <= MAX_QUARANTINE_ATTEMPTS; attempt++) {
    const client = await pool.connect();
    let activeTx = false;
    try {
      await client.query('BEGIN');
      activeTx = true;
      await acquireSharedDemoLockAndCheckEpoch(client, txOptions?.expectedDatasetEpoch);

      const { rows: [product] } = await client.query<{ id: string; sku: string; base_unit: string }>(
        'SELECT id, sku, base_unit FROM products WHERE id = $1',
        [productId],
      );
      if (!product) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy SKU.');

      const { rows: candidateOrders } = await client.query<{ id: string }>(
        `SELECT so.id
         FROM sales_orders so
         WHERE so.status IN ('CONFIRMED', 'PACKING')
           AND EXISTS (
             SELECT 1
             FROM sales_order_items soi
             JOIN product_units pu ON pu.id = soi.product_unit_id
             WHERE soi.sales_order_id = so.id AND pu.product_id = $1
           )
         ORDER BY so.id ASC
         FOR UPDATE OF so`,
        [product.id],
      );
      const lockedOrderIds = candidateOrders.map(r => r.id);
      const lockedOrderSet = new Set(lockedOrderIds);

      const { rows: [balance] } = await client.query<{
        product_id: string;
        on_hand_qty: number;
        reserved_qty: number;
        quarantine_qty: number;
      }>(
        `SELECT product_id, on_hand_qty, reserved_qty, quarantine_qty
         FROM inventory_balances
         WHERE product_id = $1
         FOR UPDATE`,
        [product.id],
      );
      if (!balance) throw new OmsBusinessError('NOT_FOUND', 'Chưa có số dư tồn kho cho SKU.');

      if (idempotencyKey) {
        const { rows: [existing] } = await client.query<{
          id: string;
          damage_code: string;
          product_id: string;
          qty_base: number;
          reason: string;
        }>(
          'SELECT id, damage_code, product_id, qty_base, reason FROM damage_records WHERE idempotency_key = $1',
          [idempotencyKey],
        );
        if (existing) {
          if (existing.product_id !== product.id || existing.qty_base !== qtyBase || existing.reason !== reason) {
            throw new OmsBusinessError(
              'DAMAGE_REPLAY_CONFLICT',
              `Mã ghi nhận hỏng đã dùng cho hồ sơ ${existing.damage_code} với nội dung khác.`,
            );
          }
          await client.query('COMMIT');
          activeTx = false;
          return {
            ok: true,
            alreadyRecorded: true,
            damageId: existing.id,
            damageCode: existing.damage_code,
            productId: product.id,
            sku: product.sku,
            qtyBase: existing.qty_base,
            totalReleasedQty: 0,
            releasedLines: [],
          };
        }
      }

      // Re-verify active order set under inventory_balances lock to catch any newly confirmed order.
      const { rows: currentActiveOrders } = await client.query<{ id: string }>(
        `SELECT so.id
         FROM sales_orders so
         WHERE so.status IN ('CONFIRMED', 'PACKING')
           AND EXISTS (
             SELECT 1
             FROM sales_order_items soi
             JOIN product_units pu ON pu.id = soi.product_unit_id
             WHERE soi.sales_order_id = so.id AND pu.product_id = $1
           )
         ORDER BY so.id ASC`,
        [product.id],
      );
      if (currentActiveOrders.some(r => !lockedOrderSet.has(r.id))) {
        await client.query('ROLLBACK');
        activeTx = false;
        continue;
      }

      const maxQuarantinable = balance.on_hand_qty - balance.quarantine_qty;
      if (qtyBase > maxQuarantinable) {
        const unit = unitLabel(product.base_unit);
        throw new OmsBusinessError(
          'INSUFFICIENT_GOOD_STOCK',
          `Lượng cách ly (${qtyBase} ${unit}) vượt quá hàng chưa cách ly trong kho (H − Q = ${maxQuarantinable} ${unit}).`,
        );
      }

      const newQuarantine = balance.quarantine_qty + qtyBase;
      const needToRelease = Math.max(0, balance.reserved_qty + newQuarantine - balance.on_hand_qty);

      const { rows: activeLines } = lockedOrderIds.length
        ? await client.query<{
            sales_order_item_id: string;
            sales_order_id: string;
            order_code: string;
            order_status: string;
            base_qty: number;
            reserved_line_qty: number;
          }>(
            `SELECT soi.id AS sales_order_item_id,
               so.id AS sales_order_id,
               so.order_code,
               so.status AS order_status,
               soi.base_qty,
               COALESCE((
                 SELECT SUM(sm.qty_delta)::integer
                 FROM stock_movements sm
                 WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
               ), 0) AS reserved_line_qty
             FROM sales_order_items soi
             JOIN sales_orders so ON so.id = soi.sales_order_id
             JOIN product_units pu ON pu.id = soi.product_unit_id
             WHERE so.id = ANY($1::uuid[]) AND pu.product_id = $2
             ORDER BY so.confirmed_at DESC NULLS LAST, so.created_at DESC, so.order_code DESC, soi.id DESC`,
            [lockedOrderIds, product.id],
          )
        : { rows: [] };

      let remainingToRelease = needToRelease;
      const releasedLines: ReleasedOrderLine[] = [];
      for (const line of activeLines) {
        if (remainingToRelease <= 0) break;
        if (line.reserved_line_qty <= 0) continue;
        const releaseQty = Math.min(remainingToRelease, line.reserved_line_qty);
        remainingToRelease -= releaseQty;
        const remainingReservedQty = line.reserved_line_qty - releaseQty;
        releasedLines.push({
          salesOrderId: line.sales_order_id,
          orderCode: line.order_code,
          orderStatus: line.order_status,
          salesOrderItemId: line.sales_order_item_id,
          releasedQty: releaseQty,
          remainingReservedQty,
          orderedBaseQty: line.base_qty,
          shortageQty: Math.max(0, line.base_qty - remainingReservedQty),
        });
      }

      if (remainingToRelease !== 0) {
        throw new OmsBusinessError(
          'INVALID_LEDGER_STATE',
          `Tổng giữ theo dòng của ${product.sku} không đủ để nhả ${needToRelease} đơn vị khi cách ly.`,
        );
      }

      const warehouseUserId = await resolveActorUserId(client, 'WAREHOUSE');
      const damageCode = await nextDocumentCode(client, 'DMG');
      const { rows: [damage] } = await client.query<{ id: string; damage_code: string; created_at: Date }>(
        `INSERT INTO damage_records (damage_code, product_id, reported_by, qty_base, reason, status, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, 'QUARANTINED', $6)
         RETURNING id, damage_code, created_at`,
        [damageCode, product.id, warehouseUserId, qtyBase, reason, idempotencyKey],
      );

      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
         VALUES ($1, 'QUARANTINE', $2, 'QUARANTINE', 'DAMAGE_RECORD', $3, $4, $5)`,
        [product.id, qtyBase, damage.id, warehouseUserId, damage.created_at],
      );

      for (const rel of releasedLines) {
        await client.query(
          `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, sales_order_item_id, ref_id, created_by, created_at)
           VALUES ($1, 'RELEASE', $2, 'RESERVED', 'DAMAGE_RECORD', $3, $4, $5, $6)`,
          [product.id, -rel.releasedQty, rel.salesOrderItemId, damage.id, warehouseUserId, damage.created_at],
        );
      }

      await client.query(
        `UPDATE inventory_balances
         SET quarantine_qty = $2,
             reserved_qty = $3,
             updated_at = $4
         WHERE product_id = $1`,
        [product.id, newQuarantine, balance.reserved_qty - needToRelease, damage.created_at],
      );

      await client.query('COMMIT');
      activeTx = false;

      return {
        ok: true,
        alreadyRecorded: false,
        damageId: damage.id,
        damageCode: damage.damage_code,
        productId: product.id,
        sku: product.sku,
        qtyBase,
        totalReleasedQty: needToRelease,
        releasedLines,
      };
    } catch (error) {
      if (activeTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const pgCode = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code) : '';
      if (pgCode === '40P01' && attempt < MAX_QUARANTINE_ATTEMPTS) {
        continue;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  throw new OmsBusinessError(
    'CONCURRENT_MODIFICATION',
    'Tập đơn đang giữ thay đổi liên tục khi chờ khóa cách ly. Vui lòng thử lại.',
  );
}

/**
 * Manager approves write-off for a quarantined main-warehouse damage record (X3).
 * Reduces ON_HAND (H) and QUARANTINE (Q) equally; leaves V and RETURNED_DAMAGED (D) unchanged.
 */
export async function writeOffDamageRecord(
  pool: Pool,
  actorRole: Role,
  damageId: string,
  resolutionNote?: string | null,
  txOptions?: TransactionOptions,
): Promise<WriteOffDamageResult> {
  if (actorRole !== 'MANAGER') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Admin/Manager mới được duyệt hủy hàng hỏng trong kho.');
  }
  const id = assertUuid(damageId, 'Mã hồ sơ hỏng');
  const note = resolutionNote?.trim() || null;

  return withTransaction(pool, async (client) => {
    const { rows: [damage] } = await client.query<{
      id: string;
      damage_code: string;
      product_id: string;
      sku: string;
      qty_base: number;
      status: string;
    }>(
      `SELECT d.id, d.damage_code, d.product_id, p.sku, d.qty_base, d.status
       FROM damage_records d
       JOIN products p ON p.id = d.product_id
       WHERE d.id = $1
       FOR UPDATE OF d`,
      [id],
    );
    if (!damage) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy hồ sơ hàng hỏng.');

    if (damage.status === 'WRITTEN_OFF') {
      return {
        ok: true,
        alreadyWrittenOff: true,
        damageId: damage.id,
        damageCode: damage.damage_code,
        productId: damage.product_id,
        sku: damage.sku,
        qtyBase: damage.qty_base,
      };
    }
    if (damage.status !== 'QUARANTINED') {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ hồ sơ hỏng đang cách ly mới có thể duyệt hủy.');
    }

    const { rows: [balance] } = await client.query<{
      on_hand_qty: number;
      reserved_qty: number;
      quarantine_qty: number;
    }>(
      'SELECT on_hand_qty, reserved_qty, quarantine_qty FROM inventory_balances WHERE product_id = $1 FOR UPDATE',
      [damage.product_id],
    );
    if (!balance || balance.on_hand_qty < damage.qty_base || balance.quarantine_qty < damage.qty_base) {
      throw new OmsBusinessError('INVALID_LEDGER_STATE', 'Số dư kho hoặc cách ly không đủ để tất toán hồ sơ hỏng.');
    }

    const managerUserId = await resolveActorUserId(client, 'MANAGER');
    const { rows: [updated] } = await client.query<{ resolved_at: Date }>(
      `UPDATE damage_records
       SET status = 'WRITTEN_OFF',
           approved_by = $2,
           resolved_at = now(),
           resolution_note = COALESCE($3, resolution_note)
       WHERE id = $1
       RETURNING resolved_at`,
      [damage.id, managerUserId, note],
    );

    await client.query(
      `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
       VALUES ($1, 'WRITE_OFF', $2, 'ON_HAND', 'DAMAGE_RECORD', $3, $4, $5)`,
      [damage.product_id, -damage.qty_base, damage.id, managerUserId, updated.resolved_at],
    );
    await client.query(
      `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, ref_id, created_by, created_at)
       VALUES ($1, 'WRITE_OFF', $2, 'QUARANTINE', 'DAMAGE_RECORD', $3, $4, $5)`,
      [damage.product_id, -damage.qty_base, damage.id, managerUserId, updated.resolved_at],
    );

    await client.query(
      `UPDATE inventory_balances
       SET on_hand_qty = on_hand_qty - $2,
           quarantine_qty = quarantine_qty - $2,
           updated_at = $3
       WHERE product_id = $1`,
      [damage.product_id, damage.qty_base, updated.resolved_at],
    );

    return {
      ok: true,
      alreadyWrittenOff: false,
      damageId: damage.id,
      damageCode: damage.damage_code,
      productId: damage.product_id,
      sku: damage.sku,
      qtyBase: damage.qty_base,
    };
  }, txOptions);
}

/**
 * Warehouse action to replenish missing reservations on an already-confirmed/packing order
 * using newly available good stock (V = H - Q - R). Never issues a new invoice or exceeds line base_qty.
 */
export async function replenishOrderReservations(
  pool: Pool,
  actorRole: Role,
  orderId: string,
  txOptions?: TransactionOptions,
): Promise<ReplenishOrderResult> {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được giữ bù tồn cho đơn bán.');
  }
  const id = assertUuid(orderId, 'Mã đơn bán');

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');
    if (order.status !== 'CONFIRMED' && order.status !== 'PACKING') {
      throw new OmsBusinessError(
        'INVALID_STATUS',
        'Chỉ được giữ bù cho đơn đang ở trạng thái Đã xác nhận (Confirmed) hoặc Đang soạn (Packing).',
      );
    }

    const { rows: lines } = await client.query<{
      id: string;
      product_id: string;
      sku: string;
      base_qty: number;
      reserved_line_qty: number;
    }>(
      `SELECT soi.id, pu.product_id, p.sku, soi.base_qty,
         COALESCE((
           SELECT SUM(sm.qty_delta)::integer
           FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
         ), 0) AS reserved_line_qty
       FROM sales_order_items soi
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE soi.sales_order_id = $1
       ORDER BY pu.product_id ASC, soi.id ASC`,
      [order.id],
    );

    const shortLines = lines
      .map(l => ({ ...l, needed: Math.max(0, l.base_qty - l.reserved_line_qty) }))
      .filter(l => l.needed > 0);

    if (shortLines.length === 0) {
      return {
        ok: true,
        alreadySatisfied: true,
        orderId: order.id,
        orderCode: order.order_code,
        reservedTotalAdded: 0,
        addedByLine: [],
        remainingShortages: [],
      };
    }

    const productIds = [...new Set(shortLines.map(l => l.product_id))].sort();
    const { rows: balances } = await client.query<{
      product_id: string;
      on_hand_qty: number;
      reserved_qty: number;
      quarantine_qty: number;
    }>(
      `SELECT product_id, on_hand_qty, reserved_qty, quarantine_qty
       FROM inventory_balances
       WHERE product_id = ANY($1::uuid[])
       ORDER BY product_id ASC
       FOR UPDATE`,
      [productIds],
    );

    const availableByProduct = new Map<string, number>();
    for (const b of balances) {
      availableByProduct.set(b.product_id, Math.max(0, b.on_hand_qty - b.quarantine_qty - b.reserved_qty));
    }

    const addedByLine: ReplenishOrderResult['addedByLine'] = [];
    const addedByProduct = new Map<string, number>();
    const remainingShortages: ReplenishOrderResult['remainingShortages'] = [];
    let reservedTotalAdded = 0;

    for (const line of shortLines) {
      const avail = availableByProduct.get(line.product_id) ?? 0;
      const take = Math.min(line.needed, avail);
      if (take > 0) {
        availableByProduct.set(line.product_id, avail - take);
        addedByLine.push({
          salesOrderItemId: line.id,
          productId: line.product_id,
          sku: line.sku,
          addedQty: take,
        });
        addedByProduct.set(line.product_id, (addedByProduct.get(line.product_id) ?? 0) + take);
        reservedTotalAdded += take;
      }
      if (line.needed - take > 0) {
        remainingShortages.push({
          salesOrderItemId: line.id,
          sku: line.sku,
          shortageQty: line.needed - take,
        });
      }
    }

    if (reservedTotalAdded === 0) {
      throw new OmsBusinessError(
        'NO_AVAILABLE_STOCK',
        'Hiện chưa có tồn khả dụng (V) để giữ bù cho các dòng đang thiếu.',
      );
    }

    const warehouseUserId = await resolveActorUserId(client, 'WAREHOUSE');
    const { rows: [{ replenished_at: replenishedAt }] } = await client.query<{ replenished_at: Date }>(
      'SELECT now() AS replenished_at',
    );

    for (const add of addedByLine) {
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, sales_order_item_id, ref_id, created_by, created_at)
         VALUES ($1, 'RESERVE', $2, 'RESERVED', 'SALES_ORDER', $3, $4, $5, $6)`,
        [add.productId, add.addedQty, add.salesOrderItemId, order.id, warehouseUserId, replenishedAt],
      );
    }

    for (const productId of productIds) {
      const added = addedByProduct.get(productId) ?? 0;
      if (added <= 0) continue;
      await client.query(
        'UPDATE inventory_balances SET reserved_qty = reserved_qty + $2, updated_at = $3 WHERE product_id = $1',
        [productId, added, replenishedAt],
      );
    }

    return {
      ok: true,
      alreadySatisfied: false,
      orderId: order.id,
      orderCode: order.order_code,
      reservedTotalAdded,
      addedByLine,
      remainingShortages,
    };
  }, txOptions);
}
