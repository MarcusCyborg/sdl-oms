import type { Pool, PoolClient } from 'pg';
import { OmsBusinessError, nextDocumentCode, resolveActorUserId, withTransaction, type TransactionOptions } from './oms-common.ts';
import type { Role } from './roles';

export { OmsBusinessError };

export type OrderChannel = 'WHOLESALE' | 'ECOMMERCE';

export type DraftLineInput = {
  productUnitId: string;
  inputQty: number;
  pricePerInputUnit?: number | string | null;
};

export type DraftOrderInput = {
  channel: OrderChannel;
  externalOrderRef?: string | null;
  customerId: string;
  shipToAddress: string;
  billToAddress: string;
  items: DraftLineInput[];
};

export type ShortageItem = {
  productId: string;
  sku: string;
  name: string;
  baseUnit: string;
  demanded: number;
  available: number;
  shortage: number;
};

export type ConfirmOrderResult =
  | { ok: true; status: 'CONFIRMED'; orderId: string; orderCode: string; invoiceCode: string }
  | { ok: false; status: 'DRAFT'; orderId: string; orderCode: string; shortages: ShortageItem[] };

export type DispatchResult = {
  ok: true;
  alreadyDispatched: boolean;
  orderId: string;
  orderCode: string;
  shipmentCode: string;
  reorderAlerts: Array<{ productId: string; sku: string; name: string; onHandMinusQuarantine: number; reorderPoint: number }>;
};

export type CancelOrderResult = {
  ok: true;
  alreadyCancelled: boolean;
  orderId: string;
  orderCode: string;
  previousStatus: string;
  invoiceCode: string | null;
  invoiceStatus: string | null;
  releasedByProduct: Array<{ productId: string; sku: string; releasedQty: number }>;
};

function normalizeDraftInput(input: DraftOrderInput) {
  if (input.channel !== 'WHOLESALE' && input.channel !== 'ECOMMERCE') {
    throw new OmsBusinessError('INVALID_INPUT', 'Kênh bán hàng không hợp lệ.');
  }
  const externalOrderRef = input.externalOrderRef?.trim() || null;
  if (input.channel === 'ECOMMERCE' && !externalOrderRef) {
    throw new OmsBusinessError('INVALID_INPUT', 'Đơn sàn TMĐT cần nhập mã đơn tham chiếu.');
  }
  const customerId = input.customerId?.trim();
  if (!customerId) {
    throw new OmsBusinessError('INVALID_INPUT', 'Vui lòng chọn khách hàng.');
  }
  const shipToAddress = input.shipToAddress?.trim();
  const billToAddress = input.billToAddress?.trim();
  if (!shipToAddress || !billToAddress) {
    throw new OmsBusinessError('INVALID_INPUT', 'Vui lòng nhập đầy đủ địa chỉ giao hàng và địa chỉ xuất hóa đơn.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new OmsBusinessError('INVALID_INPUT', 'Đơn hàng cần ít nhất một dòng sản phẩm.');
  }
  const items = input.items.map((item, idx) => {
    const productUnitId = item.productUnitId?.trim();
    if (!productUnitId) {
      throw new OmsBusinessError('INVALID_INPUT', `Dòng ${idx + 1} chưa chọn quy cách sản phẩm.`);
    }
    const inputQty = Number(item.inputQty);
    if (!Number.isSafeInteger(inputQty) || inputQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Số lượng ở dòng ${idx + 1} phải là số nguyên dương.`);
    }
    let customPrice: number | null = null;
    if (item.pricePerInputUnit !== undefined && item.pricePerInputUnit !== null && String(item.pricePerInputUnit).trim() !== '') {
      const parsed = Number(item.pricePerInputUnit);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new OmsBusinessError('INVALID_INPUT', `Đơn giá ở dòng ${idx + 1} không hợp lệ.`);
      }
      customPrice = Math.round(parsed * 100) / 100;
    }
    return { productUnitId, inputQty, customPrice };
  });
  return { channel: input.channel, externalOrderRef, customerId, shipToAddress, billToAddress, items };
}

type PreparedLine = {
  productUnitId: string;
  baseQtyPerUnitSnapshot: number;
  inputQty: number;
  baseQty: number;
  pricePerInputUnit: number;
};

async function prepareOrderLines(client: PoolClient, customerId: string, items: ReturnType<typeof normalizeDraftInput>['items']) {
  const { rowCount: customerExists } = await client.query('SELECT 1 FROM customers WHERE id = $1', [customerId]);
  if (!customerExists) throw new OmsBusinessError('INVALID_INPUT', 'Khách hàng không tồn tại.');

  const unitIds = [...new Set(items.map(i => i.productUnitId))];
  const { rows: units } = await client.query<{
    id: string;
    product_id: string;
    base_qty_per_unit: number;
    catalogue_price: string;
  }>(
    `SELECT pu.id, pu.product_id, pu.base_qty_per_unit, pu.catalogue_price
     FROM product_units pu
     JOIN products p ON p.id = pu.product_id
     WHERE pu.id = ANY($1::uuid[]) AND p.is_active = true`,
    [unitIds],
  );
  const unitMap = new Map(units.map(u => [u.id, u]));

  let totalCents = 0;
  const prepared: PreparedLine[] = items.map((item, idx) => {
    const unit = unitMap.get(item.productUnitId);
    if (!unit) throw new OmsBusinessError('INVALID_INPUT', `Quy cách ở dòng ${idx + 1} không tồn tại hoặc đã ngừng bán.`);
    const baseQty = item.inputQty * unit.base_qty_per_unit;
    if (!Number.isSafeInteger(baseQty) || baseQty <= 0) {
      throw new OmsBusinessError('INVALID_INPUT', `Số lượng quy đổi ở dòng ${idx + 1} không hợp lệ.`);
    }
    const price = item.customPrice ?? Number(unit.catalogue_price);
    const priceCents = Math.round(price * 100);
    totalCents += priceCents * item.inputQty;
    return {
      productUnitId: item.productUnitId,
      baseQtyPerUnitSnapshot: unit.base_qty_per_unit,
      inputQty: item.inputQty,
      baseQty,
      pricePerInputUnit: priceCents / 100,
    };
  });

  return { prepared, totalAmount: (totalCents / 100).toFixed(2) };
}

export async function createDraftOrder(pool: Pool, actorRole: Role, rawInput: DraftOrderInput, txOptions?: TransactionOptions) {
  if (actorRole !== 'SALES') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Sales Staff mới được tạo đơn bán.');
  }
  const input = normalizeDraftInput(rawInput);

  return withTransaction(pool, async (client) => {
    const salesUserId = await resolveActorUserId(client, 'SALES');
    const { prepared, totalAmount } = await prepareOrderLines(client, input.customerId, input.items);
    const orderCode = await nextDocumentCode(client, 'SO');
    const { rows: [order] } = await client.query<{ id: string; order_code: string }>(
      `INSERT INTO sales_orders (order_code, channel, external_order_ref, customer_id, created_by, status, ship_to_address, bill_to_address, total_amount)
       VALUES ($1, $2, $3, $4, $5, 'DRAFT', $6, $7, $8)
       RETURNING id, order_code`,
      [orderCode, input.channel, input.externalOrderRef, input.customerId, salesUserId, input.shipToAddress, input.billToAddress, totalAmount],
    );
    for (const line of prepared) {
      await client.query(
        `INSERT INTO sales_order_items (sales_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, base_qty, price_per_input_unit)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [order.id, line.productUnitId, line.baseQtyPerUnitSnapshot, line.inputQty, line.baseQty, line.pricePerInputUnit.toFixed(2)],
      );
    }
    return { orderId: order.id, orderCode: order.order_code };
  }, txOptions);
}

export async function updateDraftOrder(pool: Pool, actorRole: Role, orderId: string, rawInput: DraftOrderInput, txOptions?: TransactionOptions) {
  if (actorRole !== 'SALES') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Sales Staff mới được chỉnh sửa đơn bán.');
  }
  const input = normalizeDraftInput(rawInput);

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');
    if (order.status !== 'DRAFT') {
      throw new OmsBusinessError('INVALID_STATUS', 'Đơn đã xác nhận hoặc xử lý không được sửa thông tin thương mại.');
    }

    const { prepared, totalAmount } = await prepareOrderLines(client, input.customerId, input.items);
    await client.query(
      `UPDATE sales_orders
       SET channel = $2, external_order_ref = $3, customer_id = $4, ship_to_address = $5, bill_to_address = $6, total_amount = $7
       WHERE id = $1`,
      [order.id, input.channel, input.externalOrderRef, input.customerId, input.shipToAddress, input.billToAddress, totalAmount],
    );
    await client.query('DELETE FROM sales_order_items WHERE sales_order_id = $1', [order.id]);
    for (const line of prepared) {
      await client.query(
        `INSERT INTO sales_order_items (sales_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, base_qty, price_per_input_unit)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [order.id, line.productUnitId, line.baseQtyPerUnitSnapshot, line.inputQty, line.baseQty, line.pricePerInputUnit.toFixed(2)],
      );
    }
    return { orderId: order.id, orderCode: order.order_code };
  }, txOptions);
}

export async function confirmSalesOrder(pool: Pool, actorRole: Role, orderId: string, txOptions?: TransactionOptions): Promise<ConfirmOrderResult> {
  if (actorRole !== 'SALES') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Sales Staff mới được xác nhận đơn bán.');
  }
  if (!orderId?.trim()) {
    throw new OmsBusinessError('INVALID_INPUT', 'Thiếu mã định danh đơn hàng.');
  }

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');
    if (order.status !== 'DRAFT') {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ đơn ở trạng thái Nháp (Draft) mới được xác nhận.');
    }

    const { rows: lines } = await client.query<{
      id: string;
      product_id: string;
      sku: string;
      name: string;
      base_unit: string;
      input_qty: number;
      base_qty: number;
      price_per_input_unit: string;
    }>(
      `SELECT soi.id, pu.product_id, p.sku, p.name, p.base_unit, soi.input_qty, soi.base_qty, soi.price_per_input_unit
       FROM sales_order_items soi
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE soi.sales_order_id = $1
       ORDER BY pu.product_id ASC, soi.id ASC`,
      [order.id],
    );
    if (lines.length === 0) {
      throw new OmsBusinessError('INVALID_INPUT', 'Đơn hàng chưa có dòng sản phẩm để xác nhận.');
    }

    const productIds = [...new Set(lines.map(l => l.product_id))].sort();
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
    const balanceMap = new Map(balances.map(b => [b.product_id, b]));

    const demandByProduct = new Map<string, { sku: string; name: string; baseUnit: string; demanded: number }>();
    let totalCents = 0;
    for (const line of lines) {
      totalCents += Math.round(Number(line.price_per_input_unit) * 100) * line.input_qty;
      const existing = demandByProduct.get(line.product_id);
      if (existing) {
        existing.demanded += line.base_qty;
      } else {
        demandByProduct.set(line.product_id, {
          sku: line.sku,
          name: line.name,
          baseUnit: line.base_unit,
          demanded: line.base_qty,
        });
      }
    }

    const shortages: ShortageItem[] = [];
    for (const productId of productIds) {
      const demand = demandByProduct.get(productId)!;
      const balance = balanceMap.get(productId);
      if (!balance) throw new OmsBusinessError('INVALID_INPUT', `SKU ${demand.sku} chưa có bản ghi tồn kho.`);
      const available = balance.on_hand_qty - balance.quarantine_qty - balance.reserved_qty;
      if (demand.demanded > available) {
        shortages.push({
          productId,
          sku: demand.sku,
          name: demand.name,
          baseUnit: demand.baseUnit,
          demanded: demand.demanded,
          available,
          shortage: demand.demanded - available,
        });
      }
    }

    if (shortages.length > 0) {
      return { ok: false, status: 'DRAFT', orderId: order.id, orderCode: order.order_code, shortages };
    }

    const salesUserId = await resolveActorUserId(client, 'SALES');
    const totalAmount = (totalCents / 100).toFixed(2);
    const { rows: [confirmed] } = await client.query<{ confirmed_at: Date }>(
      "UPDATE sales_orders SET status = 'CONFIRMED', confirmed_at = now(), total_amount = $2 WHERE id = $1 RETURNING confirmed_at",
      [order.id, totalAmount],
    );
    const invoiceCode = await nextDocumentCode(client, 'INV');
    await client.query(
      `INSERT INTO invoices (invoice_code, sales_order_id, status, total_amount, issued_at)
       VALUES ($1, $2, 'ISSUED', $3, $4)`,
      [invoiceCode, order.id, totalAmount, confirmed.confirmed_at],
    );

    for (const line of lines) {
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, sales_order_item_id, ref_id, created_by, created_at)
         VALUES ($1, 'RESERVE', $2, 'RESERVED', 'SALES_ORDER', $3, $4, $5, $6)`,
        [line.product_id, line.base_qty, line.id, order.id, salesUserId, confirmed.confirmed_at],
      );
    }

    for (const productId of productIds) {
      const demand = demandByProduct.get(productId)!;
      await client.query(
        'UPDATE inventory_balances SET reserved_qty = reserved_qty + $2, updated_at = $3 WHERE product_id = $1',
        [productId, demand.demanded, confirmed.confirmed_at],
      );
    }

    return { ok: true, status: 'CONFIRMED', orderId: order.id, orderCode: order.order_code, invoiceCode };
  }, txOptions);
}

export async function startPackingOrder(pool: Pool, actorRole: Role, orderId: string, txOptions?: TransactionOptions) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được chuyển đơn sang Đang soạn.');
  }
  if (!orderId?.trim()) {
    throw new OmsBusinessError('INVALID_INPUT', 'Thiếu mã định danh đơn hàng.');
  }

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');
    if (order.status === 'PACKING') {
      return { ok: true, alreadyPacking: true, orderId: order.id, orderCode: order.order_code };
    }
    if (order.status !== 'CONFIRMED') {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ được chuyển sang Đang soạn từ trạng thái Đã xác nhận.');
    }

    const { rows: lines } = await client.query<{ id: string; base_qty: number; reserved_qty: number }>(
      `SELECT soi.id, soi.base_qty,
         COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) AS reserved_qty
       FROM sales_order_items soi
       WHERE soi.sales_order_id = $1`,
      [order.id],
    );
    if (lines.length === 0 || lines.some(l => l.reserved_qty < l.base_qty)) {
      throw new OmsBusinessError('INSUFFICIENT_RESERVATION', 'Đơn chưa giữ đủ tồn theo dòng để chuyển sang soạn hàng.');
    }

    await client.query("UPDATE sales_orders SET status = 'PACKING' WHERE id = $1", [order.id]);
    return { ok: true, alreadyPacking: false, orderId: order.id, orderCode: order.order_code };
  }, txOptions);
}

export async function dispatchSalesOrder(
  pool: Pool,
  actorRole: Role,
  orderId: string,
  input: { carrierMethod: string; trackingCode?: string | null },
  txOptions?: TransactionOptions,
): Promise<DispatchResult> {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được bàn giao vận chuyển.');
  }
  if (!orderId?.trim()) {
    throw new OmsBusinessError('INVALID_INPUT', 'Thiếu mã định danh đơn hàng.');
  }
  const carrierMethod = input.carrierMethod?.trim();
  if (!carrierMethod) {
    throw new OmsBusinessError('INVALID_INPUT', 'Vui lòng nhập phương thức vận chuyển.');
  }
  const trackingCode = input.trackingCode?.trim() || null;

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');

    const { rows: [existingShipment] } = await client.query<{ id: string; shipment_code: string }>(
      'SELECT id, shipment_code FROM shipments WHERE sales_order_id = $1',
      [order.id],
    );
    if (existingShipment) {
      return {
        ok: true,
        alreadyDispatched: true,
        orderId: order.id,
        orderCode: order.order_code,
        shipmentCode: existingShipment.shipment_code,
        reorderAlerts: [],
      };
    }

    if (order.status !== 'PACKING') {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ được bàn giao đơn đang ở trạng thái Đang soạn (Packing).');
    }

    const { rows: lines } = await client.query<{
      id: string;
      product_id: string;
      sku: string;
      name: string;
      reorder_point: number;
      base_qty: number;
      reserved_line_qty: number;
    }>(
      `SELECT soi.id, pu.product_id, p.sku, p.name, p.reorder_point, soi.base_qty,
         COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) AS reserved_line_qty
       FROM sales_order_items soi
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE soi.sales_order_id = $1
       ORDER BY pu.product_id ASC, soi.id ASC`,
      [order.id],
    );
    if (lines.length === 0) {
      throw new OmsBusinessError('INVALID_INPUT', 'Đơn hàng không có dòng hàng để xuất.');
    }

    const productIds = [...new Set(lines.map(l => l.product_id))].sort();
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
    const balanceMap = new Map(balances.map(b => [b.product_id, b]));

    const shipByProduct = new Map<string, { sku: string; name: string; reorderPoint: number; qty: number }>();
    for (const line of lines) {
      if (line.reserved_line_qty !== line.base_qty) {
        throw new OmsBusinessError(
          'INSUFFICIENT_RESERVATION',
          `Dòng ${line.sku} mới giữ ${line.reserved_line_qty}/${line.base_qty}, chưa đủ lượng giữ để bàn giao.`,
        );
      }
      const prev = shipByProduct.get(line.product_id);
      if (prev) prev.qty += line.base_qty;
      else shipByProduct.set(line.product_id, { sku: line.sku, name: line.name, reorderPoint: line.reorder_point, qty: line.base_qty });
    }

    for (const productId of productIds) {
      const ship = shipByProduct.get(productId)!;
      const balance = balanceMap.get(productId);
      if (!balance || balance.on_hand_qty < ship.qty || balance.reserved_qty < ship.qty) {
        throw new OmsBusinessError('INSUFFICIENT_RESERVATION', `Tồn hoặc giữ của ${ship.sku} không đủ để xuất kho.`);
      }
    }

    const warehouseUserId = await resolveActorUserId(client, 'WAREHOUSE');
    const shipmentCode = await nextDocumentCode(client, 'SHP');
    const { rows: [shipment] } = await client.query<{ id: string; shipment_code: string; dispatched_at: Date }>(
      `INSERT INTO shipments (shipment_code, sales_order_id, dispatched_by, carrier_method, tracking_code)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, shipment_code, dispatched_at`,
      [shipmentCode, order.id, warehouseUserId, carrierMethod, trackingCode],
    );

    for (const line of lines) {
      await client.query(
        `INSERT INTO shipment_items (shipment_id, sales_order_item_id, shipped_base_qty)
         VALUES ($1, $2, $3)`,
        [shipment.id, line.id, line.base_qty],
      );
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, sales_order_item_id, ref_id, created_by, created_at)
         VALUES ($1, 'SHIP_OUT', $2, 'ON_HAND', 'SHIPMENT', $3, $4, $5, $6)`,
        [line.product_id, -line.base_qty, line.id, shipment.id, warehouseUserId, shipment.dispatched_at],
      );
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, sales_order_item_id, ref_id, created_by, created_at)
         VALUES ($1, 'SHIP_OUT', $2, 'RESERVED', 'SHIPMENT', $3, $4, $5, $6)`,
        [line.product_id, -line.base_qty, line.id, shipment.id, warehouseUserId, shipment.dispatched_at],
      );
    }

    const reorderAlerts: DispatchResult['reorderAlerts'] = [];
    for (const productId of productIds) {
      const ship = shipByProduct.get(productId)!;
      const { rows: [updatedBalance] } = await client.query<{ on_hand_qty: number; quarantine_qty: number }>(
        `UPDATE inventory_balances
         SET on_hand_qty = on_hand_qty - $2, reserved_qty = reserved_qty - $2, updated_at = $3
         WHERE product_id = $1
         RETURNING on_hand_qty, quarantine_qty`,
        [productId, ship.qty, shipment.dispatched_at],
      );
      const onHandMinusQuarantine = updatedBalance.on_hand_qty - updatedBalance.quarantine_qty;
      if (onHandMinusQuarantine < ship.reorderPoint) {
        reorderAlerts.push({
          productId,
          sku: ship.sku,
          name: ship.name,
          onHandMinusQuarantine,
          reorderPoint: ship.reorderPoint,
        });
      }
    }

    await client.query("UPDATE sales_orders SET status = 'SHIPPED' WHERE id = $1", [order.id]);

    return {
      ok: true,
      alreadyDispatched: false,
      orderId: order.id,
      orderCode: order.order_code,
      shipmentCode: shipment.shipment_code,
      reorderAlerts,
    };
  }, txOptions);
}

export async function completeSalesOrder(pool: Pool, actorRole: Role, orderId: string, txOptions?: TransactionOptions) {
  if (actorRole !== 'WAREHOUSE') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Warehouse Staff mới được đánh dấu giao thành công.');
  }
  if (!orderId?.trim()) {
    throw new OmsBusinessError('INVALID_INPUT', 'Thiếu mã định danh đơn hàng.');
  }

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');
    if (order.status === 'COMPLETED') {
      return { ok: true, alreadyCompleted: true, orderId: order.id, orderCode: order.order_code };
    }
    if (order.status !== 'SHIPPED') {
      throw new OmsBusinessError('INVALID_STATUS', 'Chỉ được đánh dấu hoàn tất cho đơn đã bàn giao vận chuyển (Shipped).');
    }

    const { rowCount: hasShipment } = await client.query('SELECT 1 FROM shipments WHERE sales_order_id = $1', [order.id]);
    if (!hasShipment) {
      throw new OmsBusinessError('INVALID_STATUS', 'Đơn chưa có phiếu xuất kho.');
    }

    await client.query("UPDATE sales_orders SET status = 'COMPLETED' WHERE id = $1", [order.id]);
    return { ok: true, alreadyCompleted: false, orderId: order.id, orderCode: order.order_code };
  }, txOptions);
}

export async function cancelSalesOrder(pool: Pool, actorRole: Role, orderId: string, txOptions?: TransactionOptions): Promise<CancelOrderResult> {
  if (actorRole !== 'SALES') {
    throw new OmsBusinessError('FORBIDDEN_ROLE', 'Chỉ vai trò Sales Staff mới được hủy đơn bán.');
  }
  if (!orderId?.trim()) {
    throw new OmsBusinessError('INVALID_INPUT', 'Thiếu mã định danh đơn hàng.');
  }

  return withTransaction(pool, async (client) => {
    const { rows: [order] } = await client.query<{ id: string; order_code: string; status: string }>(
      'SELECT id, order_code, status FROM sales_orders WHERE id = $1 FOR UPDATE',
      [orderId],
    );
    if (!order) throw new OmsBusinessError('NOT_FOUND', 'Không tìm thấy đơn bán.');

    const { rows: [invoice] } = await client.query<{ id: string; invoice_code: string; status: string }>(
      'SELECT id, invoice_code, status FROM invoices WHERE sales_order_id = $1 FOR UPDATE',
      [order.id],
    );

    if (order.status === 'CANCELLED') {
      return {
        ok: true,
        alreadyCancelled: true,
        orderId: order.id,
        orderCode: order.order_code,
        previousStatus: 'CANCELLED',
        invoiceCode: invoice?.invoice_code ?? null,
        invoiceStatus: invoice?.status ?? null,
        releasedByProduct: [],
      };
    }

    const { rows: [existingShipment] } = await client.query<{ id: string }>(
      'SELECT id FROM shipments WHERE sales_order_id = $1',
      [order.id],
    );
    if (existingShipment || !['DRAFT', 'CONFIRMED', 'PACKING'].includes(order.status)) {
      throw new OmsBusinessError(
        'INVALID_STATUS',
        'Đơn đã bàn giao vận chuyển hoặc hoàn tất không thể hủy trước xuất.',
      );
    }

    if (order.status === 'DRAFT') {
      await client.query("UPDATE sales_orders SET status = 'CANCELLED' WHERE id = $1", [order.id]);
      return {
        ok: true,
        alreadyCancelled: false,
        orderId: order.id,
        orderCode: order.order_code,
        previousStatus: 'DRAFT',
        invoiceCode: null,
        invoiceStatus: null,
        releasedByProduct: [],
      };
    }

    // Lock order lines and inventory balances in the exact same product_id order as confirm & dispatch
    const { rows: lines } = await client.query<{
      id: string;
      product_id: string;
      sku: string;
      reserved_line_qty: number;
    }>(
      `SELECT soi.id, pu.product_id, p.sku,
         COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) AS reserved_line_qty
       FROM sales_order_items soi
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE soi.sales_order_id = $1
       ORDER BY pu.product_id ASC, soi.id ASC`,
      [order.id],
    );

    const productIds = [...new Set(lines.map(l => l.product_id))].sort();
    const balanceMap = new Map<string, { reserved_qty: number }>();
    if (productIds.length > 0) {
      const { rows: balances } = await client.query<{ product_id: string; reserved_qty: number }>(
        `SELECT product_id, reserved_qty
         FROM inventory_balances
         WHERE product_id = ANY($1::uuid[])
         ORDER BY product_id ASC
         FOR UPDATE`,
        [productIds],
      );
      for (const b of balances) balanceMap.set(b.product_id, b);
    }

    const salesUserId = await resolveActorUserId(client, 'SALES');
    const { rows: [{ cancelled_at: cancelledAt }] } = await client.query<{ cancelled_at: Date }>('SELECT now() AS cancelled_at');

    const releaseByProduct = new Map<string, { sku: string; qty: number }>();
    for (const line of lines) {
      if (line.reserved_line_qty < 0) {
        throw new OmsBusinessError('INVALID_LEDGER_STATE', `Lượng giữ của dòng ${line.sku} không hợp lệ.`);
      }
      if (line.reserved_line_qty === 0) continue;
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, qty_delta, balance_bucket, ref_type, sales_order_item_id, ref_id, created_by, created_at)
         VALUES ($1, 'RELEASE', $2, 'RESERVED', 'SALES_ORDER', $3, $4, $5, $6)`,
        [line.product_id, -line.reserved_line_qty, line.id, order.id, salesUserId, cancelledAt],
      );
      const prev = releaseByProduct.get(line.product_id);
      if (prev) prev.qty += line.reserved_line_qty;
      else releaseByProduct.set(line.product_id, { sku: line.sku, qty: line.reserved_line_qty });
    }

    const releasedSummary: CancelOrderResult['releasedByProduct'] = [];
    for (const productId of productIds) {
      const rel = releaseByProduct.get(productId);
      if (!rel || rel.qty === 0) continue;
      const balance = balanceMap.get(productId);
      if (!balance || balance.reserved_qty < rel.qty) {
        throw new OmsBusinessError('INSUFFICIENT_RESERVATION', `Số dư đang giữ của ${rel.sku} không đủ để nhả giữ.`);
      }
      await client.query(
        'UPDATE inventory_balances SET reserved_qty = reserved_qty - $2, updated_at = $3 WHERE product_id = $1',
        [productId, rel.qty, cancelledAt],
      );
      releasedSummary.push({ productId, sku: rel.sku, releasedQty: rel.qty });
    }

    let finalInvoiceCode: string | null = invoice?.invoice_code ?? null;
    let finalInvoiceStatus: string | null = invoice?.status ?? null;
    if (invoice && invoice.status === 'ISSUED') {
      const { rows: [voided] } = await client.query<{ invoice_code: string; status: string }>(
        "UPDATE invoices SET status = 'VOID', voided_at = $2 WHERE id = $1 RETURNING invoice_code, status",
        [invoice.id, cancelledAt],
      );
      finalInvoiceCode = voided.invoice_code;
      finalInvoiceStatus = voided.status;
    }

    await client.query("UPDATE sales_orders SET status = 'CANCELLED' WHERE id = $1", [order.id]);

    return {
      ok: true,
      alreadyCancelled: false,
      orderId: order.id,
      orderCode: order.order_code,
      previousStatus: order.status,
      invoiceCode: finalInvoiceCode,
      invoiceStatus: finalInvoiceStatus,
      releasedByProduct: releasedSummary,
    };
  }, txOptions);
}
