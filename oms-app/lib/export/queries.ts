import 'server-only';
import { db } from '../db';
import type { bucketLabels } from '../format';
import { parseCalendarDate, toVnDateString, vnDayStartUtc, vnNextDayStartUtc } from '../reporting/period';
import type { SalesOrderQueueKind } from '../reporting/queries';
import type { Role } from '../roles';

const VALID_BUCKETS = new Set<keyof typeof bucketLabels>([
  'ON_HAND',
  'RESERVED',
  'QUARANTINE',
  'RETURNED_DAMAGED',
]);

const VALID_QUEUES = new Set<SalesOrderQueueKind>([
  'ready-drafts',
  'shortage-drafts',
  'blocked',
  'today',
  'to-pack',
  'ready-dispatch',
]);

export type WarehouseInventoryExportRow = {
  id: string;
  sku: string;
  name: string;
  brand: string | null;
  is_active: boolean;
  base_unit: string;
  pack_specs: string;
  on_hand: number;
  reserved: number;
  quarantine: number;
  returned_damaged: number;
  available: number;
  incoming: number;
  reorder_point: number;
  written_off_total: number;
  latest_receipt: string | null;
};

export type WarehouseMovementExportRow = {
  id: string;
  created_at: Date;
  vn_date: string;
  sku: string;
  product_name: string;
  base_unit: string;
  movement_type: string;
  balance_bucket: keyof typeof bucketLabels;
  qty_delta: number;
  ref_type: string;
  ref_code: string;
  actor: string;
};

export type WarehouseDailyExportRow = {
  vn_date: string;
  sku: string;
  product_name: string;
  base_unit: string;
  stock_in: number;
  return_restock: number;
  ship_out: number;
  write_off: number;
  net_on_hand: number;
};

export async function getWarehouseExcelData(filters: {
  q?: string | null;
  sku?: string | null;
  from?: string | null;
  to?: string | null;
  bucket?: string | null;
  mismatchOnly?: boolean;
}) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [nowRow] } = await client.query<{ now: Date }>('SELECT now() AS now');
    const readAt = nowRow.now;

    const search = (filters.q ?? '').trim().slice(0, 100);
    const exactSku = (filters.sku ?? '').trim().slice(0, 64);
    const mismatchOnly = Boolean(filters.mismatchOnly);
    const filterFrom = parseCalendarDate(filters.from);
    const filterTo = parseCalendarDate(filters.to);
    const rawBucket = (filters.bucket ?? '').trim();
    const filterBucket = VALID_BUCKETS.has(rawBucket as keyof typeof bucketLabels)
      ? (rawBucket as keyof typeof bucketLabels)
      : null;

    const { rows: inventoryRows } = await client.query<WarehouseInventoryExportRow>(
      `SELECT p.id, p.sku, p.name, p.brand, p.is_active, p.base_unit,
         COALESCE(specs.pack_specs, '') AS pack_specs,
         b.on_hand_qty AS on_hand,
         b.reserved_qty AS reserved,
         b.quarantine_qty AS quarantine,
         b.returned_damaged_qty AS returned_damaged,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available,
         incoming.qty AS incoming,
         p.reorder_point,
         COALESCE(wo.written_off_total, 0)::integer AS written_off_total,
         latest.receipt_code AS latest_receipt
       FROM products p
       JOIN inventory_balances b ON b.product_id = p.id
       LEFT JOIN LATERAL (
         SELECT string_agg(pu.unit_name || ' (' || pu.base_qty_per_unit || ')', ', ' ORDER BY pu.base_qty_per_unit, pu.unit_name) AS pack_specs
         FROM product_units pu
         WHERE pu.product_id = p.id
       ) specs ON true
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(GREATEST(item.ordered_base_qty - COALESCE(received.qty, 0), 0)), 0)::integer AS qty
         FROM purchase_order_items item
         JOIN product_units pu ON pu.id = item.product_unit_id
         JOIN purchase_orders po ON po.id = item.purchase_order_id
         LEFT JOIN LATERAL (
           SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id
         ) received ON true
         WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
       ) incoming
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(ABS(m.qty_delta)), 0)::integer AS written_off_total
         FROM stock_movements m
         WHERE m.product_id = p.id
           AND m.movement_type = 'WRITE_OFF'
           AND m.balance_bucket IN ('ON_HAND', 'RETURNED_DAMAGED')
       ) wo
       CROSS JOIN LATERAL (
         SELECT
           COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'ON_HAND'), 0) AS h,
           COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RESERVED'), 0) AS r,
           COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'QUARANTINE'), 0) AS q,
           COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RETURNED_DAMAGED'), 0) AS d
         FROM stock_movements
         WHERE product_id = p.id
       ) journal
       LEFT JOIN LATERAL (
         SELECT gr.receipt_code
         FROM goods_receipt_items gri
         JOIN product_units pu ON pu.id = gri.received_unit_id
         JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
         WHERE pu.product_id = p.id
         ORDER BY gr.received_at DESC, gr.receipt_code DESC
         LIMIT 1
       ) latest ON true
       WHERE ($1 = '' OR lower(p.sku) = lower($1))
         AND ($2 = '' OR strpos(lower(concat_ws(' ', p.sku, p.name, p.brand)), lower($2)) > 0)
         AND (p.is_active OR $1 <> '' OR $3)
         AND (
           NOT $3
           OR b.on_hand_qty <> journal.h
           OR b.reserved_qty <> journal.r
           OR b.quarantine_qty <> journal.q
           OR b.returned_damaged_qty <> journal.d
         )
       ORDER BY p.sku`,
      [exactSku, search, mismatchOnly],
    );

    const productIds = inventoryRows.map(r => r.id);
    let movements: WarehouseMovementExportRow[] = [];
    let dailySummary: WarehouseDailyExportRow[] = [];

    if (productIds.length > 0) {
      const mParams: unknown[] = [productIds];
      const mClauses = ['m.product_id = ANY($1::uuid[])'];
      if (filterFrom) {
        mParams.push(vnDayStartUtc(filterFrom));
        mClauses.push(`m.created_at >= $${mParams.length}`);
      }
      if (filterTo) {
        mParams.push(vnNextDayStartUtc(filterTo));
        mClauses.push(`m.created_at < $${mParams.length}`);
      }
      if (filterBucket) {
        mParams.push(filterBucket);
        mClauses.push(`m.balance_bucket = $${mParams.length}`);
      }

      const { rows: mRows } = await client.query<WarehouseMovementExportRow>(
        `SELECT m.id, m.created_at,
           to_char(m.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS vn_date,
           p.sku, p.name AS product_name, p.base_unit,
           m.movement_type, m.balance_bucket, m.qty_delta, m.ref_type,
           CASE m.ref_type
             WHEN 'GOODS_RECEIPT' THEN COALESCE(gr.receipt_code, '')
             WHEN 'SALES_ORDER' THEN COALESCE(so.order_code, '')
             WHEN 'SHIPMENT' THEN COALESCE(shp.shipment_code, '')
             WHEN 'DAMAGE_RECORD' THEN COALESCE(dmg.damage_code, '')
             WHEN 'SALES_RETURN' THEN COALESCE(sr.return_code, '')
             ELSE ''
           END AS ref_code,
           u.full_name AS actor
         FROM stock_movements m
         JOIN products p ON p.id = m.product_id
         JOIN users u ON u.id = m.created_by
         LEFT JOIN goods_receipts gr ON m.ref_type = 'GOODS_RECEIPT' AND gr.id = m.ref_id
         LEFT JOIN sales_orders so ON m.ref_type = 'SALES_ORDER' AND so.id = m.ref_id
         LEFT JOIN shipments shp ON m.ref_type = 'SHIPMENT' AND shp.id = m.ref_id
         LEFT JOIN damage_records dmg ON m.ref_type = 'DAMAGE_RECORD' AND dmg.id = m.ref_id
         LEFT JOIN sales_returns sr ON m.ref_type = 'SALES_RETURN' AND sr.id = m.ref_id
         WHERE ${mClauses.join(' AND ')}
         ORDER BY m.created_at DESC, p.sku ASC, m.id`,
        mParams,
      );
      movements = mRows;

      const dParams: unknown[] = [productIds];
      const dClauses = [`m.product_id = ANY($1::uuid[])`, `m.balance_bucket = 'ON_HAND'`];
      if (filterFrom) {
        dParams.push(vnDayStartUtc(filterFrom));
        dClauses.push(`m.created_at >= $${dParams.length}`);
      }
      if (filterTo) {
        dParams.push(vnNextDayStartUtc(filterTo));
        dClauses.push(`m.created_at < $${dParams.length}`);
      }

      const { rows: dRows } = await client.query<WarehouseDailyExportRow>(
        `SELECT
           to_char(m.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS vn_date,
           p.sku, p.name AS product_name, p.base_unit,
           COALESCE(SUM(m.qty_delta) FILTER (WHERE m.movement_type = 'STOCK_IN'), 0)::integer AS stock_in,
           COALESCE(SUM(m.qty_delta) FILTER (WHERE m.movement_type = 'RETURN_RESTOCK'), 0)::integer AS return_restock,
           COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.movement_type = 'SHIP_OUT'), 0)::integer AS ship_out,
           COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.movement_type = 'WRITE_OFF'), 0)::integer AS write_off,
           COALESCE(SUM(m.qty_delta), 0)::integer AS net_on_hand
         FROM stock_movements m
         JOIN products p ON p.id = m.product_id
         WHERE ${dClauses.join(' AND ')}
         GROUP BY 1, p.sku, p.name, p.base_unit
         ORDER BY 1 DESC, p.sku ASC`,
        dParams,
      );
      dailySummary = dRows;
    }

    await client.query('COMMIT');
    return {
      readAt,
      filters: {
        q: search,
        sku: exactSku,
        from: filterFrom,
        to: filterTo,
        bucket: filterBucket,
        mismatchOnly,
      },
      inventoryRows,
      movements,
      dailySummary,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type SalesOrderExportRow = {
  id: string;
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  customer_name: string;
  status: string;
  total_amount: string | null;
  invoice_code: string | null;
  invoice_status: string | null;
  shipment_code: string | null;
  carrier_method: string | null;
  tracking_code: string | null;
  ship_to_address: string;
  created_at: Date;
  dispatched_at: Date | null;
  line_count: number;
  total_base_qty: number;
  has_shortage: boolean;
  has_reservation_shortage: boolean;
};

export type SalesOrderLineExportRow = {
  order_code: string;
  external_order_ref: string | null;
  channel: string;
  status: string;
  customer_name: string;
  sku: string;
  product_name: string;
  unit_name: string;
  base_unit: string;
  input_qty: number;
  base_qty: number;
  reserved_base_qty: number;
  price_per_input_unit: string | null;
  line_total: string | null;
};

export async function getSalesOrdersExportData(options: {
  role: Role;
  tab?: string | null;
  queue?: string | null;
  q?: string | null;
  channel?: string | null;
}) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [nowRow] } = await client.query<{ now: Date }>('SELECT now() AS now');
    const readAt = nowRow.now;
    const hideMoney = options.role === 'WAREHOUSE';

    const rawQueue = (options.queue ?? '').trim();
    const activeQueue = VALID_QUEUES.has(rawQueue as SalesOrderQueueKind)
      ? (rawQueue as SalesOrderQueueKind)
      : null;
    const tab = (options.tab ?? 'all').trim();
    const search = (options.q ?? '').trim().slice(0, 100);
    const channel =
      options.channel === 'WHOLESALE' || options.channel === 'ECOMMERCE'
        ? options.channel
        : '';

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (activeQueue) {
      const todayVn = toVnDateString(readAt);
      const dayStart = vnDayStartUtc(todayVn);
      const dayEnd = vnNextDayStartUtc(todayVn);

      if (activeQueue === 'ready-drafts') {
        clauses.push(`o.status = 'DRAFT'
          AND EXISTS (SELECT 1 FROM sales_order_items soi WHERE soi.sales_order_id = o.id)
          AND NOT EXISTS (
            SELECT 1 FROM sales_order_items soi
            JOIN product_units pu ON pu.id = soi.product_unit_id
            JOIN inventory_balances b ON b.product_id = pu.product_id
            WHERE soi.sales_order_id = o.id
            GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
            HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
          )`);
      } else if (activeQueue === 'shortage-drafts') {
        clauses.push(`o.status = 'DRAFT'
          AND EXISTS (
            SELECT 1 FROM sales_order_items soi
            JOIN product_units pu ON pu.id = soi.product_unit_id
            JOIN inventory_balances b ON b.product_id = pu.product_id
            WHERE soi.sales_order_id = o.id
            GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
            HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
          )`);
      } else if (activeQueue === 'blocked') {
        clauses.push(`o.status IN ('CONFIRMED', 'PACKING')
          AND EXISTS (
            SELECT 1 FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) < soi.base_qty
          )`);
      } else if (activeQueue === 'today') {
        params.push(dayStart, dayEnd, readAt);
        clauses.push(`o.created_at >= $${params.length - 2} AND o.created_at < $${params.length - 1} AND o.created_at <= $${params.length}`);
      } else if (activeQueue === 'to-pack') {
        clauses.push(`o.status = 'CONFIRMED'
          AND NOT EXISTS (
            SELECT 1 FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) < soi.base_qty
          )`);
      } else if (activeQueue === 'ready-dispatch') {
        clauses.push(`o.status = 'PACKING'
          AND NOT EXISTS (
            SELECT 1 FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) < soi.base_qty
          )`);
      }
    } else if (options.role === 'WAREHOUSE') {
      clauses.push(`o.status IN ('CONFIRMED', 'PACKING', 'SHIPPED', 'COMPLETED', 'RETURNED')`);
    }

    if (!activeQueue) {
      if (tab === 'SHORTAGE') {
        clauses.push(`o.status IN ('CONFIRMED', 'PACKING')
          AND EXISTS (
            SELECT 1 FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) < soi.base_qty
          )`);
      } else if (tab === 'DONE') {
        clauses.push(`o.status IN ('SHIPPED', 'COMPLETED')`);
      } else if (tab === 'EXCEPTION') {
        clauses.push(`o.status IN ('CANCELLED', 'RETURNED')`);
      } else if (tab === 'DRAFT' || tab === 'CONFIRMED' || tab === 'PACKING') {
        params.push(tab);
        clauses.push(`o.status = $${params.length}`);
      }
    }

    if (channel) {
      params.push(channel);
      clauses.push(`o.channel = $${params.length}`);
    }

    if (search) {
      params.push(search);
      const pIdx = params.length;
      clauses.push(
        `strpos(lower(concat_ws(' ', o.order_code, c.name, o.external_order_ref, ${hideMoney ? "''" : 'inv.invoice_code'}, shp.shipment_code)), lower($${pIdx})) > 0`,
      );
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const { rows: orders } = await client.query<SalesOrderExportRow>(
      `SELECT o.id, o.order_code, o.channel, o.external_order_ref, c.name AS customer_name, o.status,
         ${hideMoney ? 'NULL::text AS total_amount, NULL::text AS invoice_code, NULL::text AS invoice_status' : 'o.total_amount::text AS total_amount, inv.invoice_code, inv.status AS invoice_status'},
         shp.shipment_code, shp.carrier_method, shp.tracking_code, o.ship_to_address,
         o.created_at, shp.dispatched_at,
         COALESCE(agg.line_count, 0)::integer AS line_count,
         COALESCE(agg.total_base_qty, 0)::integer AS total_base_qty,
         COALESCE(draft_check.has_shortage, false) AS has_shortage,
         COALESCE(res_check.has_reservation_shortage, false) AS has_reservation_shortage
       FROM sales_orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN invoices inv ON inv.sales_order_id = o.id
       LEFT JOIN shipments shp ON shp.sales_order_id = o.id
       LEFT JOIN LATERAL (
         SELECT count(*)::integer AS line_count, COALESCE(SUM(soi.base_qty), 0)::integer AS total_base_qty
         FROM sales_order_items soi
         WHERE soi.sales_order_id = o.id
       ) agg ON true
       LEFT JOIN LATERAL (
         SELECT EXISTS (
           SELECT 1 FROM sales_order_items soi
           JOIN product_units pu ON pu.id = soi.product_unit_id
           JOIN inventory_balances b ON b.product_id = pu.product_id
           WHERE soi.sales_order_id = o.id
           GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
           HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
         ) AS has_shortage
       ) draft_check ON o.status = 'DRAFT'
       LEFT JOIN LATERAL (
         SELECT EXISTS (
           SELECT 1 FROM sales_order_items soi
           WHERE soi.sales_order_id = o.id
             AND COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) < soi.base_qty
         ) AS has_reservation_shortage
       ) res_check ON o.status IN ('CONFIRMED', 'PACKING')
       ${whereSql}
       ORDER BY o.created_at DESC, o.order_code DESC`,
      params,
    );

    const orderIds = orders.map(o => o.id);
    let lines: SalesOrderLineExportRow[] = [];
    if (orderIds.length > 0) {
      const { rows: lineRows } = await client.query<SalesOrderLineExportRow>(
        `SELECT o.order_code, o.external_order_ref, o.channel, o.status, c.name AS customer_name,
           p.sku, p.name AS product_name, pu.unit_name, p.base_unit,
           soi.input_qty, soi.base_qty,
           COALESCE((
             SELECT SUM(sm.qty_delta)::integer
             FROM stock_movements sm
             WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
           ), 0) AS reserved_base_qty,
           ${hideMoney ? 'NULL::text AS price_per_input_unit, NULL::text AS line_total' : 'soi.price_per_input_unit::text AS price_per_input_unit, (soi.price_per_input_unit * soi.input_qty)::text AS line_total'}
         FROM sales_order_items soi
         JOIN sales_orders o ON o.id = soi.sales_order_id
         JOIN customers c ON c.id = o.customer_id
         JOIN product_units pu ON pu.id = soi.product_unit_id
         JOIN products p ON p.id = pu.product_id
         WHERE o.id = ANY($1::uuid[])
         ORDER BY o.created_at DESC, o.order_code DESC, p.sku ASC, soi.id`,
        [orderIds],
      );
      lines = lineRows;
    }

    await client.query('COMMIT');
    return {
      readAt,
      hideMoney,
      filters: { activeQueue, tab, q: search, channel },
      orders,
      lines,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
