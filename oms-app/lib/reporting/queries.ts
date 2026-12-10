import type { Pool, PoolClient } from 'pg';
import type { Role } from '../roles.ts';
import {
  buildBuckets,
  parseCalendarDate,
  toVnDateString,
  vnDayStartUtc,
  vnNextDayStartUtc,
  type ReportChannelFilter,
  type ReportGrain,
  type ResolvedPeriod,
} from './period.ts';

async function withReadSnapshot<T>(
  pool: Pool,
  fn: (client: PoolClient, readAt: Date) => Promise<T>,
  referenceNow?: Date,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    let readAt: Date;
    if (referenceNow) {
      readAt = referenceNow;
    } else {
      const { rows: [row] } = await client.query<{ read_at: Date }>('SELECT now() AS read_at');
      readAt = row.read_at;
    }
    const result = await fn(client, readAt);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function periodRangeClause(column: string, startParam: string, endParam: string, isOpenParam: string) {
  return `${column} >= ${startParam} AND (CASE WHEN ${isOpenParam} THEN ${column} <= ${endParam} ELSE ${column} < ${endParam} END)`;
}

function getEffectiveEnd(period: ResolvedPeriod, readAt: Date): Date {
  return period.isOpen ? readAt : period.endExclusive;
}

// ============================================================================
// 1. Role-based Overview Queries for /
// ============================================================================

export type OverviewReadyDraftRow = {
  id: string;
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  customer: string;
  total_amount: string;
  created_at: Date;
};

export type OverviewShortageDraftRow = {
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  customer: string;
  sku: string;
  product_name: string;
  base_unit: string;
  demanded: number;
  available: number;
  shortage: number;
  incoming: number;
  created_at: Date;
};

export type OverviewBlockedOrderRow = {
  order_code: string;
  order_status: string;
  sales_order_item_id: string;
  sku: string;
  product_name: string;
  base_unit: string;
  base_qty: number;
  reserved_qty: number;
  shortage_qty: number;
  available_now: number;
  damage_codes: string[];
};

export type SalesOverviewData = {
  readAt: Date;
  todayVn: string;
  readyDraftCount: number;
  shortageDraftOrderCount: number;
  blockedOrderCount: number;
  todayOrderTotal: number;
  todayWholesaleCount: number;
  todayEcommerceCount: number;
  previewLimit: number;
  readyDrafts: OverviewReadyDraftRow[];
  shortageDrafts: OverviewShortageDraftRow[];
  blockedOrderRows: OverviewBlockedOrderRow[];
};

export type WarehouseQueueOrderRow = {
  id: string;
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  customer: string;
  status: string;
  line_count: number;
  total_base_qty: number;
  created_at: Date;
  confirmed_at: Date | null;
};

export type WarehouseReceivingPoRow = {
  id: string;
  po_code: string;
  supplier_name: string;
  status: string;
  reason: string | null;
  sent_at: Date;
  line_count: number;
  ordered_total: number;
  received_total: number;
  undelivered_total: number;
};

export type WarehouseReorderAlertRow = {
  unit_name: string | null;
  sku: string;
  name: string;
  base_unit: string;
  on_hand: number;
  quarantine: number;
  reorder_point: number;
  incoming: number;
};

export type WarehouseOverviewData = {
  readAt: Date;
  toPackCount: number;
  readyDispatchCount: number;
  blockedOrderCount: number;
  poReceivingCount: number;
  reorderAlertCount: number;
  previewLimit: number;
  blockedOrderRows: OverviewBlockedOrderRow[];
  toPackOrders: WarehouseQueueOrderRow[];
  readyDispatchOrders: WarehouseQueueOrderRow[];
  receivingPos: WarehouseReceivingPoRow[];
  reorderAlerts: WarehouseReorderAlertRow[];
};

export type ManagerPendingPoRow = {
  id: string;
  po_code: string;
  supplier_name: string;
  reason: string | null;
  created_at: Date;
  line_count: number;
  ordered_total: number;
};

export type ManagerPendingDamageRow = {
  id: string;
  damage_code: string;
  sku: string;
  product_name: string;
  base_unit: string;
  qty_base: number;
  reason: string;
  status: string;
  created_at: Date;
  affected_orders: number;
};

export type ManagerPendingReturnRow = {
  id: string;
  return_code: string;
  shipment_code: string;
  order_code: string;
  customer_name: string;
  total_damaged: number;
  created_at: Date;
};

export type ManagerMismatchSkuRow = {
  sku: string;
  name: string;
  base_unit: string;
  is_active: boolean;
  diff_h: number;
  diff_r: number;
  diff_q: number;
  diff_d: number;
};

export type ManagerOverviewData = {
  readAt: Date;
  pendingPoCount: number;
  pendingDamageCount: number;
  pendingReturnWriteOffCount: number;
  blockedOrderCount: number;
  mismatchSkuCount: number;
  totalSkuCount: number;
  reorderAlertCount: number;
  queueLimit: number;
  pendingApprovals: ManagerPendingPoRow[];
  pendingDamageRecords: ManagerPendingDamageRow[];
  pendingReturnWriteOffs: ManagerPendingReturnRow[];
  blockedOrderRows: OverviewBlockedOrderRow[];
  mismatchSkus: ManagerMismatchSkuRow[];
  reorderAlerts: WarehouseReorderAlertRow[];
};

const BLOCKED_ORDER_LINES_SQL = `
  SELECT so.order_code, so.status AS order_status, soi.id AS sales_order_item_id,
    p.sku, p.name AS product_name, p.base_unit, soi.base_qty,
    COALESCE(res.qty, 0)::integer AS reserved_qty,
    (soi.base_qty - COALESCE(res.qty, 0))::integer AS shortage_qty,
    (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available_now,
    COALESCE(dmg_links.codes, '{}') AS damage_codes
  FROM sales_order_items soi
  JOIN sales_orders so ON so.id = soi.sales_order_id
  JOIN product_units pu ON pu.id = soi.product_unit_id
  JOIN products p ON p.id = pu.product_id
  JOIN inventory_balances b ON b.product_id = p.id
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(sm.qty_delta), 0)::integer AS qty
    FROM stock_movements sm
    WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
  ) res ON true
  LEFT JOIN LATERAL (
    SELECT array_agg(DISTINCT dmg.damage_code ORDER BY dmg.damage_code) AS codes
    FROM stock_movements sm
    JOIN damage_records dmg ON dmg.id = sm.ref_id
    WHERE sm.sales_order_item_id = soi.id AND sm.ref_type = 'DAMAGE_RECORD' AND sm.movement_type = 'RELEASE'
  ) dmg_links ON true
  WHERE so.status IN ('CONFIRMED', 'PACKING')
    AND COALESCE(res.qty, 0) < soi.base_qty
  ORDER BY so.confirmed_at ASC NULLS LAST, so.order_code ASC, p.sku ASC, soi.id ASC
`;

const DRAFT_STATUS_CTE_SQL = `
  WITH draft_sku_demand AS (
    SELECT o.id AS order_id,
      pu.product_id,
      SUM(soi.base_qty)::integer AS demanded,
      (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available
    FROM sales_orders o
    JOIN sales_order_items soi ON soi.sales_order_id = o.id
    JOIN product_units pu ON pu.id = soi.product_unit_id
    JOIN inventory_balances b ON b.product_id = pu.product_id
    WHERE o.status = 'DRAFT'
    GROUP BY o.id, pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
  ),
  draft_flags AS (
    SELECT o.id AS order_id,
      COUNT(d.product_id)::integer AS sku_count,
      COALESCE(BOOL_OR(d.demanded > d.available), false) AS has_shortage
    FROM sales_orders o
    LEFT JOIN draft_sku_demand d ON d.order_id = o.id
    WHERE o.status = 'DRAFT'
    GROUP BY o.id
  )
`;

export async function getSalesOverview(
  pool: Pool,
  options: { referenceNow?: Date; previewLimit?: number } = {},
): Promise<SalesOverviewData> {
  const previewLimit = options.previewLimit ?? 20;
  return withReadSnapshot(
    pool,
    async (client, readAt) => {
      const todayVn = toVnDateString(readAt);
      const dayStart = vnDayStartUtc(todayVn);
      const dayEnd = vnNextDayStartUtc(todayVn);

      const { rows: [counts] } = await client.query<{
        ready_draft_count: number;
        shortage_draft_order_count: number;
        blocked_order_count: number;
      }>(
        `${DRAFT_STATUS_CTE_SQL}
         SELECT
           (SELECT COUNT(*)::integer FROM draft_flags WHERE sku_count > 0 AND NOT has_shortage) AS ready_draft_count,
           (SELECT COUNT(*)::integer FROM draft_flags WHERE has_shortage) AS shortage_draft_order_count,
           (SELECT COUNT(DISTINCT soi.sales_order_id)::integer
            FROM sales_order_items soi
            JOIN sales_orders so ON so.id = soi.sales_order_id
            WHERE so.status IN ('CONFIRMED', 'PACKING')
              AND COALESCE((
                SELECT SUM(sm.qty_delta)::integer
                FROM stock_movements sm
                WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
              ), 0) < soi.base_qty) AS blocked_order_count`,
      );
      const { rows: [todayCounts] } = await client.query<{
        total_today: number;
        wholesale_today: number;
        ecommerce_today: number;
      }>(
        `SELECT COUNT(*)::integer AS total_today,
           COUNT(*) FILTER (WHERE channel = 'WHOLESALE')::integer AS wholesale_today,
           COUNT(*) FILTER (WHERE channel = 'ECOMMERCE')::integer AS ecommerce_today
         FROM sales_orders
         WHERE created_at >= $1 AND created_at < $2 AND created_at <= $3`,
        [dayStart, dayEnd, readAt],
      );
      const { rows: readyDrafts } = await client.query<OverviewReadyDraftRow>(
        `${DRAFT_STATUS_CTE_SQL}
         SELECT o.id, o.order_code, o.channel, o.external_order_ref, c.name AS customer, o.total_amount, o.created_at
         FROM draft_flags df
         JOIN sales_orders o ON o.id = df.order_id
         JOIN customers c ON c.id = o.customer_id
         WHERE df.sku_count > 0 AND NOT df.has_shortage
         ORDER BY o.created_at DESC, o.order_code DESC
         LIMIT $1`,
        [previewLimit],
      );
      const { rows: shortageDrafts } = await client.query<OverviewShortageDraftRow>(
        `SELECT o.order_code, o.channel, o.external_order_ref, c.name AS customer,
           p.sku, p.name AS product_name, p.base_unit,
           SUM(soi.base_qty)::integer AS demanded,
           (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available,
           (SUM(soi.base_qty) - (b.on_hand_qty - b.quarantine_qty - b.reserved_qty))::integer AS shortage,
           COALESCE((
             SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::integer
             FROM purchase_order_items item
             JOIN product_units ipu ON ipu.id = item.product_unit_id
             JOIN purchase_orders po ON po.id = item.purchase_order_id
             LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
             WHERE ipu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
           ), 0)::integer AS incoming,
           o.created_at
         FROM sales_orders o
         JOIN customers c ON c.id = o.customer_id
         JOIN sales_order_items soi ON soi.sales_order_id = o.id
         JOIN product_units pu ON pu.id = soi.product_unit_id
         JOIN products p ON p.id = pu.product_id
         JOIN inventory_balances b ON b.product_id = p.id
         WHERE o.status = 'DRAFT'
         GROUP BY o.id, o.order_code, o.channel, o.external_order_ref, c.name, o.created_at,
                  p.id, p.sku, p.name, p.base_unit, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
         HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
         ORDER BY o.created_at DESC, p.sku ASC
         LIMIT $1`,
        [previewLimit],
      );
      const { rows: blockedOrderRows } = await client.query<OverviewBlockedOrderRow>(
        `${BLOCKED_ORDER_LINES_SQL} LIMIT $1`,
        [previewLimit],
      );

      return {
        readAt,
        todayVn,
        readyDraftCount: counts.ready_draft_count,
        shortageDraftOrderCount: counts.shortage_draft_order_count,
        blockedOrderCount: counts.blocked_order_count,
        todayOrderTotal: todayCounts.total_today,
        todayWholesaleCount: todayCounts.wholesale_today,
        todayEcommerceCount: todayCounts.ecommerce_today,
        previewLimit,
        readyDrafts,
        shortageDrafts,
        blockedOrderRows,
      };
    },
    options.referenceNow,
  );
}

export async function getWarehouseOverview(
  pool: Pool,
  options: { previewLimit?: number } = {},
): Promise<WarehouseOverviewData> {
  const previewLimit = options.previewLimit ?? 20;
  return withReadSnapshot(pool, async (client, readAt) => {
    const activeOrdersCte = `
      WITH active_orders AS (
        SELECT o.id, o.order_code, o.channel, o.external_order_ref, c.name AS customer, o.status,
          o.created_at, o.confirmed_at,
          COUNT(soi.id)::integer AS line_count,
          COALESCE(SUM(soi.base_qty), 0)::integer AS total_base_qty,
          EXISTS (
            SELECT 1
            FROM sales_order_items l
            WHERE l.sales_order_id = o.id
              AND COALESCE((
                SELECT SUM(sm.qty_delta)::integer
                FROM stock_movements sm
                WHERE sm.sales_order_item_id = l.id AND sm.balance_bucket = 'RESERVED'
              ), 0) < l.base_qty
          ) AS has_reservation_shortage
        FROM sales_orders o
        JOIN customers c ON c.id = o.customer_id
        LEFT JOIN sales_order_items soi ON soi.sales_order_id = o.id
        WHERE o.status IN ('CONFIRMED', 'PACKING')
        GROUP BY o.id, c.name
      )
    `;

    const receivingPoBase = `
      SELECT po.id, po.po_code, s.name AS supplier_name, po.status, po.reason, po.sent_at,
        COUNT(poi.id)::integer AS line_count,
        COALESCE(SUM(poi.ordered_base_qty), 0)::integer AS ordered_total,
        COALESCE(SUM(rec.qty), 0)::integer AS received_total,
        COALESCE(SUM(GREATEST(poi.ordered_base_qty - COALESCE(rec.qty, 0), 0)), 0)::integer AS undelivered_total
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(gri.received_base_qty), 0)::integer AS qty
        FROM goods_receipt_items gri
        WHERE gri.po_item_id = poi.id
      ) rec ON true
      WHERE po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
      GROUP BY po.id, s.name
      HAVING COALESCE(SUM(GREATEST(poi.ordered_base_qty - COALESCE(rec.qty, 0), 0)), 0) > 0
    `;

    const { rows: [orderCounts] } = await client.query<{
      to_pack_count: number;
      ready_dispatch_count: number;
      blocked_order_count: number;
    }>(
      `${activeOrdersCte}
       SELECT
         COUNT(*) FILTER (WHERE status = 'CONFIRMED' AND NOT has_reservation_shortage)::integer AS to_pack_count,
         COUNT(*) FILTER (WHERE status = 'PACKING' AND NOT has_reservation_shortage)::integer AS ready_dispatch_count,
         COUNT(*) FILTER (WHERE has_reservation_shortage)::integer AS blocked_order_count
       FROM active_orders`,
    );
    const { rows: [poCountRow] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM (${receivingPoBase}) q`,
    );
    const { rows: [reorderCountRow] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt
       FROM products p
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.is_active AND (b.on_hand_qty - b.quarantine_qty) < p.reorder_point`,
    );
    const { rows: blockedOrderRows } = await client.query<OverviewBlockedOrderRow>(
      `${BLOCKED_ORDER_LINES_SQL} LIMIT $1`,
      [previewLimit],
    );
    const { rows: toPackOrders } = await client.query<WarehouseQueueOrderRow>(
      `${activeOrdersCte}
       SELECT id, order_code, channel, external_order_ref, customer, status, line_count, total_base_qty, created_at, confirmed_at
       FROM active_orders
       WHERE status = 'CONFIRMED' AND NOT has_reservation_shortage
       ORDER BY confirmed_at ASC NULLS LAST, created_at ASC, order_code ASC
       LIMIT $1`,
      [previewLimit],
    );
    const { rows: readyDispatchOrders } = await client.query<WarehouseQueueOrderRow>(
      `${activeOrdersCte}
       SELECT id, order_code, channel, external_order_ref, customer, status, line_count, total_base_qty, created_at, confirmed_at
       FROM active_orders
       WHERE status = 'PACKING' AND NOT has_reservation_shortage
       ORDER BY confirmed_at ASC NULLS LAST, created_at ASC, order_code ASC
       LIMIT $1`,
      [previewLimit],
    );
    const { rows: receivingPos } = await client.query<WarehouseReceivingPoRow>(
      `${receivingPoBase}
       ORDER BY sent_at ASC, po_code ASC
       LIMIT $1`,
      [previewLimit],
    );
    const { rows: reorderAlerts } = await client.query<WarehouseReorderAlertRow>(
      `SELECT p.sku, p.name, p.base_unit,
         (SELECT unit_name FROM product_units WHERE product_id = p.id AND base_qty_per_unit = 1 ORDER BY unit_name LIMIT 1) AS unit_name, b.on_hand_qty AS on_hand, b.quarantine_qty AS quarantine, p.reorder_point,
         COALESCE((
           SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::integer
           FROM purchase_order_items item
           JOIN product_units pu ON pu.id = item.product_unit_id
           JOIN purchase_orders po ON po.id = item.purchase_order_id
           LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
           WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
         ), 0)::integer AS incoming
       FROM products p
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.is_active AND (b.on_hand_qty - b.quarantine_qty) < p.reorder_point
       ORDER BY p.sku`,
    );

    return {
      readAt,
      toPackCount: orderCounts.to_pack_count,
      readyDispatchCount: orderCounts.ready_dispatch_count,
      blockedOrderCount: orderCounts.blocked_order_count,
      poReceivingCount: poCountRow.cnt,
      reorderAlertCount: reorderCountRow.cnt,
      previewLimit,
      blockedOrderRows,
      toPackOrders,
      readyDispatchOrders,
      receivingPos,
      reorderAlerts,
    };
  });
}

export async function getManagerOverview(
  pool: Pool,
  options: { queueLimit?: number } = {},
): Promise<ManagerOverviewData> {
  const queueLimit = options.queueLimit ?? 50;
  return withReadSnapshot(pool, async (client, readAt) => {
    const mismatchCte = `
      WITH journal_by_sku AS (
        SELECT product_id,
          COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'ON_HAND'), 0)::integer AS h,
          COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RESERVED'), 0)::integer AS r,
          COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'QUARANTINE'), 0)::integer AS q,
          COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RETURNED_DAMAGED'), 0)::integer AS d
        FROM stock_movements
        GROUP BY product_id
      ),
      sku_reconcile AS (
        SELECT p.sku, p.name, p.base_unit, p.is_active,
          (b.on_hand_qty - COALESCE(j.h, 0))::integer AS diff_h,
          (b.reserved_qty - COALESCE(j.r, 0))::integer AS diff_r,
          (b.quarantine_qty - COALESCE(j.q, 0))::integer AS diff_q,
          (b.returned_damaged_qty - COALESCE(j.d, 0))::integer AS diff_d
        FROM products p
        JOIN inventory_balances b ON b.product_id = p.id
        LEFT JOIN journal_by_sku j ON j.product_id = p.id
      )
    `;

    const { rows: [counts] } = await client.query<{
      pending_po_count: number;
      pending_damage_count: number;
      pending_return_count: number;
      blocked_order_count: number;
      reorder_alert_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::integer FROM purchase_orders
          WHERE status = 'PENDING_APPROVAL' AND approved_by IS NULL AND sent_at IS NULL) AS pending_po_count,
         (SELECT COUNT(*)::integer FROM damage_records WHERE status = 'QUARANTINED') AS pending_damage_count,
         (SELECT COUNT(*)::integer FROM (
           SELECT sr.id
           FROM sales_returns sr
           JOIN sales_return_items sri ON sri.sales_return_id = sr.id
           WHERE sr.damaged_written_off_at IS NULL
           GROUP BY sr.id
           HAVING COALESCE(SUM(sri.damaged_base_qty), 0) > 0
         ) pr) AS pending_return_count,
         (SELECT COUNT(DISTINCT soi.sales_order_id)::integer
          FROM sales_order_items soi
          JOIN sales_orders so ON so.id = soi.sales_order_id
          WHERE so.status IN ('CONFIRMED', 'PACKING')
            AND COALESCE((
              SELECT SUM(sm.qty_delta)::integer
              FROM stock_movements sm
              WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
            ), 0) < soi.base_qty) AS blocked_order_count,
         (SELECT COUNT(*)::integer
          FROM products p
          JOIN inventory_balances b ON b.product_id = p.id
          WHERE p.is_active AND (b.on_hand_qty - b.quarantine_qty) < p.reorder_point) AS reorder_alert_count`,
    );
    const { rows: [skuStats] } = await client.query<{ total_sku_count: number; mismatch_sku_count: number }>(
      `${mismatchCte}
       SELECT
         COUNT(*)::integer AS total_sku_count,
         COUNT(*) FILTER (WHERE diff_h <> 0 OR diff_r <> 0 OR diff_q <> 0 OR diff_d <> 0)::integer AS mismatch_sku_count
       FROM sku_reconcile`,
    );
    const { rows: pendingApprovals } = await client.query<ManagerPendingPoRow>(
      `SELECT po.id, po.po_code, s.name AS supplier_name, po.reason, po.created_at,
         COUNT(poi.id)::integer AS line_count,
         COALESCE(SUM(poi.ordered_base_qty), 0)::integer AS ordered_total
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
       WHERE po.status = 'PENDING_APPROVAL' AND po.approved_by IS NULL AND po.sent_at IS NULL
       GROUP BY po.id, s.name
       ORDER BY po.created_at ASC, po.po_code ASC
       LIMIT $1`,
      [queueLimit],
    );
    const { rows: pendingDamageRecords } = await client.query<ManagerPendingDamageRow>(
      `SELECT dmg.id, dmg.damage_code, p.sku, p.name AS product_name, p.base_unit,
         dmg.qty_base, dmg.reason, dmg.status, dmg.created_at,
         (SELECT COUNT(DISTINCT soi.sales_order_id)::integer
          FROM stock_movements m
          JOIN sales_order_items soi ON soi.id = m.sales_order_item_id
          WHERE m.ref_type = 'DAMAGE_RECORD' AND m.ref_id = dmg.id AND m.movement_type = 'RELEASE') AS affected_orders
       FROM damage_records dmg
       JOIN products p ON p.id = dmg.product_id
       WHERE dmg.status = 'QUARANTINED'
       ORDER BY dmg.created_at ASC, dmg.damage_code ASC
       LIMIT $1`,
      [queueLimit],
    );
    const { rows: pendingReturnWriteOffs } = await client.query<ManagerPendingReturnRow>(
      `SELECT sr.id, sr.return_code, shp.shipment_code, so.order_code, c.name AS customer_name,
         COALESCE(SUM(sri.damaged_base_qty), 0)::integer AS total_damaged,
         sr.created_at
       FROM sales_returns sr
       JOIN shipments shp ON shp.id = sr.shipment_id
       JOIN sales_orders so ON so.id = shp.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       JOIN sales_return_items sri ON sri.sales_return_id = sr.id
       WHERE sr.damaged_written_off_at IS NULL
       GROUP BY sr.id, shp.shipment_code, so.order_code, c.name
       HAVING COALESCE(SUM(sri.damaged_base_qty), 0) > 0
       ORDER BY sr.created_at ASC, sr.return_code ASC
       LIMIT $1`,
      [queueLimit],
    );
    const { rows: blockedOrderRows } = await client.query<OverviewBlockedOrderRow>(`${BLOCKED_ORDER_LINES_SQL} LIMIT 20`);
    const { rows: mismatchSkus } = await client.query<ManagerMismatchSkuRow>(
      `${mismatchCte}
       SELECT sku, name, base_unit, is_active, diff_h, diff_r, diff_q, diff_d
       FROM sku_reconcile
       WHERE diff_h <> 0 OR diff_r <> 0 OR diff_q <> 0 OR diff_d <> 0
       ORDER BY sku ASC
       LIMIT 20`,
    );
    const { rows: reorderAlerts } = await client.query<WarehouseReorderAlertRow>(
      `SELECT p.sku, p.name, p.base_unit,
         (SELECT unit_name FROM product_units WHERE product_id = p.id AND base_qty_per_unit = 1 ORDER BY unit_name LIMIT 1) AS unit_name, b.on_hand_qty AS on_hand, b.quarantine_qty AS quarantine, p.reorder_point,
         COALESCE((
           SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::integer
           FROM purchase_order_items item
           JOIN product_units pu ON pu.id = item.product_unit_id
           JOIN purchase_orders po ON po.id = item.purchase_order_id
           LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
           WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
         ), 0)::integer AS incoming
       FROM products p
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.is_active AND (b.on_hand_qty - b.quarantine_qty) < p.reorder_point
       ORDER BY p.sku`,
    );

    return {
      readAt,
      pendingPoCount: counts.pending_po_count,
      pendingDamageCount: counts.pending_damage_count,
      pendingReturnWriteOffCount: counts.pending_return_count,
      blockedOrderCount: counts.blocked_order_count,
      mismatchSkuCount: skuStats.mismatch_sku_count,
      totalSkuCount: skuStats.total_sku_count,
      reorderAlertCount: counts.reorder_alert_count,
      queueLimit,
      pendingApprovals,
      pendingDamageRecords,
      pendingReturnWriteOffs,
      blockedOrderRows,
      mismatchSkus,
      reorderAlerts,
    };
  });
}

// ============================================================================
// 2. Paginated Filtered Queue Queries (for KPI click-throughs)
// ============================================================================

export type SalesOrderQueueKind =
  | 'ready-drafts'
  | 'shortage-drafts'
  | 'blocked'
  | 'today'
  | 'to-pack'
  | 'ready-dispatch';

export type SalesQueueRow = {
  id: string;
  order_code: string;
  status: string;
  channel: string;
  external_order_ref: string | null;
  customer: string;
  total_amount: string | null;
  invoice_code: string | null;
  invoice_status: string | null;
  shipment_code: string | null;
  created_at: Date;
  confirmed_at: Date | null;
  shortage_summary: string | null;
};

export async function listSalesOrderQueuePage(
  pool: Pool,
  options: {
    queue: SalesOrderQueueKind;
    role: Role;
    page?: number;
    pageSize?: number;
    referenceNow?: Date;
  },
): Promise<{ total: number; page: number; pageSize: number; rows: SalesQueueRow[] }> {
  const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 20));
  const requestedPage = Math.max(1, options.page ?? 1);
  const hideMoney = options.role === 'WAREHOUSE';

  return withReadSnapshot(
    pool,
    async (client, readAt) => {
      const todayVn = toVnDateString(readAt);
      const dayStart = vnDayStartUtc(todayVn);
      const dayEnd = vnNextDayStartUtc(todayVn);

      let baseWhere = 'false';
      let orderBy = 'o.created_at DESC, o.order_code DESC';
      let params: unknown[] = [];

      if (options.queue === 'ready-drafts') {
        baseWhere = `o.status = 'DRAFT'
          AND EXISTS (SELECT 1 FROM sales_order_items soi WHERE soi.sales_order_id = o.id)
          AND NOT EXISTS (
            SELECT 1
            FROM sales_order_items soi
            JOIN product_units pu ON pu.id = soi.product_unit_id
            JOIN inventory_balances b ON b.product_id = pu.product_id
            WHERE soi.sales_order_id = o.id
            GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
            HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
          )`;
      } else if (options.queue === 'shortage-drafts') {
        baseWhere = `o.status = 'DRAFT'
          AND EXISTS (
            SELECT 1
            FROM sales_order_items soi
            JOIN product_units pu ON pu.id = soi.product_unit_id
            JOIN inventory_balances b ON b.product_id = pu.product_id
            WHERE soi.sales_order_id = o.id
            GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
            HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
          )`;
      } else if (options.queue === 'blocked') {
        baseWhere = `o.status IN ('CONFIRMED', 'PACKING')
          AND EXISTS (
            SELECT 1
            FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((
                SELECT SUM(sm.qty_delta)::integer
                FROM stock_movements sm
                WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
              ), 0) < soi.base_qty
          )`;
        orderBy = 'o.confirmed_at ASC NULLS LAST, o.order_code ASC';
      } else if (options.queue === 'today') {
        baseWhere = 'o.created_at >= $1 AND o.created_at < $2 AND o.created_at <= $3';
        params = [dayStart, dayEnd, readAt];
      } else if (options.queue === 'to-pack') {
        baseWhere = `o.status = 'CONFIRMED'
          AND NOT EXISTS (
            SELECT 1
            FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((
                SELECT SUM(sm.qty_delta)::integer
                FROM stock_movements sm
                WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
              ), 0) < soi.base_qty
          )`;
        orderBy = 'o.confirmed_at ASC NULLS LAST, o.order_code ASC';
      } else if (options.queue === 'ready-dispatch') {
        baseWhere = `o.status = 'PACKING'
          AND NOT EXISTS (
            SELECT 1
            FROM sales_order_items soi
            WHERE soi.sales_order_id = o.id
              AND COALESCE((
                SELECT SUM(sm.qty_delta)::integer
                FROM stock_movements sm
                WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
              ), 0) < soi.base_qty
          )`;
        orderBy = 'o.confirmed_at ASC NULLS LAST, o.order_code ASC';
      }

      const { rows: [countRow] } = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::integer AS cnt FROM sales_orders o WHERE ${baseWhere}`,
        params,
      );
      const total = countRow.cnt;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(requestedPage, totalPages);
      const safeOffset = (safePage - 1) * pageSize;

      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;

      const { rows } = await client.query<SalesQueueRow>(
        `SELECT o.id, o.order_code, o.status, o.channel, o.external_order_ref, c.name AS customer,
           ${hideMoney ? 'NULL::text AS total_amount' : 'o.total_amount::text AS total_amount'},
           inv.invoice_code, inv.status AS invoice_status, shp.shipment_code,
           o.created_at, o.confirmed_at,
           CASE
             WHEN o.status = 'DRAFT' THEN (
               SELECT string_agg(sub.sku || ' thiếu ' || sub.shortage::text, ', ' ORDER BY sub.sku)
               FROM (
                 SELECT p.sku, (SUM(soi.base_qty) - (b.on_hand_qty - b.quarantine_qty - b.reserved_qty))::integer AS shortage
                 FROM sales_order_items soi
                 JOIN product_units pu ON pu.id = soi.product_unit_id
                 JOIN products p ON p.id = pu.product_id
                 JOIN inventory_balances b ON b.product_id = p.id
                 WHERE soi.sales_order_id = o.id
                 GROUP BY p.id, p.sku, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
                 HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
               ) sub
             )
             WHEN o.status IN ('CONFIRMED', 'PACKING') THEN (
               SELECT string_agg(p.sku || ' thiếu giữ ' || (soi.base_qty - COALESCE(res.qty, 0))::text, ', ' ORDER BY p.sku)
               FROM sales_order_items soi
               JOIN product_units pu ON pu.id = soi.product_unit_id
               JOIN products p ON p.id = pu.product_id
               LEFT JOIN LATERAL (
                 SELECT COALESCE(SUM(sm.qty_delta), 0)::integer AS qty
                 FROM stock_movements sm
                 WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
               ) res ON true
               WHERE soi.sales_order_id = o.id AND COALESCE(res.qty, 0) < soi.base_qty
             )
             ELSE NULL
           END AS shortage_summary
         FROM sales_orders o
         JOIN customers c ON c.id = o.customer_id
         LEFT JOIN invoices inv ON inv.sales_order_id = o.id
         LEFT JOIN shipments shp ON shp.sales_order_id = o.id
         WHERE ${baseWhere}
         ORDER BY ${orderBy}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...params, pageSize, safeOffset],
      );

      return { total, page: safePage, pageSize, rows };
    },
    options.referenceNow,
  );
}

export async function listPurchaseOrderQueuePage(
  pool: Pool,
  options: { queue: 'pending-approval' | 'receiving'; page?: number; pageSize?: number },
) {
  const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 20));
  const requestedPage = Math.max(1, options.page ?? 1);

  return withReadSnapshot(pool, async client => {
    const baseSelect =
      options.queue === 'pending-approval'
        ? `SELECT po.id, po.po_code, po.status, po.approved_by,
             app_u.full_name AS approved_by_name, cr_u.full_name AS created_by_name,
             s.name AS supplier_name, po.reason, po.review_note,
             po.created_at, po.sent_at, po.closed_at,
             COUNT(DISTINCT poi.id)::integer AS line_count,
             COALESCE(SUM(poi.ordered_base_qty), 0)::integer AS ordered_total,
             COALESCE(SUM(rec.qty), 0)::integer AS received_total,
             GREATEST(COALESCE(SUM(poi.ordered_base_qty), 0) - COALESCE(SUM(rec.qty), 0), 0)::integer AS undelivered_total,
             0::integer AS incoming_total,
             (SELECT COUNT(*)::integer FROM goods_receipts gr WHERE gr.purchase_order_id = po.id) AS receipt_count
           FROM purchase_orders po
           JOIN suppliers s ON s.id = po.supplier_id
           JOIN users cr_u ON cr_u.id = po.created_by
           LEFT JOIN users app_u ON app_u.id = po.approved_by
           LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
           LEFT JOIN LATERAL (SELECT SUM(gri.received_base_qty) AS qty FROM goods_receipt_items gri WHERE gri.po_item_id = poi.id) rec ON true
           WHERE po.status = 'PENDING_APPROVAL' AND po.approved_by IS NULL AND po.sent_at IS NULL
           GROUP BY po.id, app_u.full_name, cr_u.full_name, s.name`
        : `SELECT po.id, po.po_code, po.status, po.approved_by,
             app_u.full_name AS approved_by_name, cr_u.full_name AS created_by_name,
             s.name AS supplier_name, po.reason, po.review_note,
             po.created_at, po.sent_at, po.closed_at,
             COUNT(DISTINCT poi.id)::integer AS line_count,
             COALESCE(SUM(poi.ordered_base_qty), 0)::integer AS ordered_total,
             COALESCE(SUM(rec.qty), 0)::integer AS received_total,
             GREATEST(COALESCE(SUM(poi.ordered_base_qty), 0) - COALESCE(SUM(rec.qty), 0), 0)::integer AS undelivered_total,
             GREATEST(COALESCE(SUM(poi.ordered_base_qty), 0) - COALESCE(SUM(rec.qty), 0), 0)::integer AS incoming_total,
             (SELECT COUNT(*)::integer FROM goods_receipts gr WHERE gr.purchase_order_id = po.id) AS receipt_count
           FROM purchase_orders po
           JOIN suppliers s ON s.id = po.supplier_id
           JOIN users cr_u ON cr_u.id = po.created_by
           LEFT JOIN users app_u ON app_u.id = po.approved_by
           JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
           LEFT JOIN LATERAL (SELECT SUM(gri.received_base_qty) AS qty FROM goods_receipt_items gri WHERE gri.po_item_id = poi.id) rec ON true
           WHERE po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
           GROUP BY po.id, app_u.full_name, cr_u.full_name, s.name
           HAVING GREATEST(COALESCE(SUM(poi.ordered_base_qty), 0) - COALESCE(SUM(rec.qty), 0), 0) > 0`;

    const { rows: [countRow] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM (${baseSelect}) q`,
    );
    const total = countRow.cnt;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * pageSize;

    const { rows } = await client.query(
      `${baseSelect} ORDER BY created_at ASC, po_code ASC LIMIT $1 OFFSET $2`,
      [pageSize, offset],
    );
    return { total, page: safePage, pageSize, rows };
  });
}

// ============================================================================
// 3. Executive Report Queries for /bao-cao?tab=dieu-hanh
// ============================================================================

export type OrderTrendPoint = {
  key: string;
  from: string;
  to: string;
  label: string;
  fullLabel: string;
  wholesale: number;
  ecommerce: number;
  total: number;
};

export type FlowTrendPoint = {
  key: string;
  from: string;
  to: string;
  label: string;
  fullLabel: string;
  stockIn: number;
  returnRestock: number;
  inboundTotal: number;
  shipOut: number;
  writeOff: number;
  outboundTotal: number;
};

export type FlowScopeOption = {
  units: Array<{ base_unit: string; sku_count: number }>;
  skus: Array<{ sku: string; name: string; base_unit: string; is_active: boolean }>;
  selectedSku: string;
  selectedUnit: string;
  scopeLabel: string;
};

export type ExecutiveReportData = {
  readAt: Date;
  period: ResolvedPeriod;
  grain: ReportGrain;
  channel: ReportChannelFilter;
  kpis: {
    soTotal: number;
    soWholesale: number;
    soEcommerce: number;
    invoiceValueVnd: string;
    invoiceCount: number;
    invoiceVoidedInPeriodCount: number;
    grCount: number;
    shpCount: number;
  };
  orderTrend: OrderTrendPoint[];
  flowScope: FlowScopeOption;
  flowTrend: FlowTrendPoint[];
  channelMix: {
    totalValueVnd: string;
    wholesaleValueVnd: string;
    wholesaleCount: number;
    wholesaleSharePct: number | null;
    ecommerceValueVnd: string;
    ecommerceCount: number;
    ecommerceSharePct: number | null;
  };
  periodExceptions: {
    returnCount: number;
    returnWithDamagedCount: number;
    damageRecordCount: number;
  };
  currentQueue: {
    pendingPoCount: number;
    pendingDamageCount: number;
    pendingReturnWriteOffCount: number;
    blockedOrderCount: number;
    mismatchSkuCount: number;
  };
};

type ExecutiveOptions = {
  period: ResolvedPeriod;
  grain: ReportGrain;
  channel?: ReportChannelFilter;
  flowUnit?: string | null;
  flowSku?: string | null;
  referenceNow?: Date;
};

export async function getExecutiveReport(pool: Pool, options: ExecutiveOptions): Promise<ExecutiveReportData> {
  return withReadSnapshot(pool, (client, readAt) => readExecutive(client, readAt, options), options.referenceNow);
}

export async function getExecutiveReportDetails(
  pool: Pool, options: ExecutiveOptions, drill?: Omit<DrilldownOptions, 'period' | 'flowUnit' | 'flowSku' | 'referenceNow'>,
) {
  return withReadSnapshot(pool, async (client, readAt) => {
    const executive = await readExecutive(client, readAt, options);
    const drilldown = drill ? await readDrilldown(client, readAt, {
      ...drill, period: options.period, channel: executive.channel || drill.channel,
      flowUnit: executive.flowScope.selectedUnit, flowSku: executive.flowScope.selectedSku,
    }) : null;
    return { executive, drilldown };
  }, options.referenceNow);
}

async function readExecutive(client: PoolClient, readAt: Date, options: ExecutiveOptions): Promise<ExecutiveReportData> {
  const { period, grain } = options;
  const channel: ReportChannelFilter =
    options.channel === 'WHOLESALE' || options.channel === 'ECOMMERCE' ? options.channel : '';

  const endBound = getEffectiveEnd(period, readAt);
  const startTs = period.startInclusive;
  const isOpen = period.isOpen;

  const soChannelClause = channel ? 'AND so.channel = $4' : '';
  const soParams = channel ? [startTs, endBound, isOpen, channel] : [startTs, endBound, isOpen];

  const validInvoiceWhere = `
    ${periodRangeClause('inv.issued_at', '$1', '$2', '$3')}
    AND (inv.voided_at IS NULL OR (CASE WHEN $3 THEN inv.voided_at > $2 ELSE inv.voided_at >= $2 END))
    ${soChannelClause}
  `;

  const { rows: [soStats] } = await client.query<{ total: number; wholesale: number; ecommerce: number }>(
    `SELECT
       COUNT(*)::integer AS total,
       COUNT(*) FILTER (WHERE so.channel = 'WHOLESALE')::integer AS wholesale,
       COUNT(*) FILTER (WHERE so.channel = 'ECOMMERCE')::integer AS ecommerce
     FROM sales_orders so
     WHERE ${periodRangeClause('so.created_at', '$1', '$2', '$3')} ${soChannelClause}`,
    soParams,
  );
  const { rows: [invStats] } = await client.query<{ cnt: number; total_vnd: string }>(
    `SELECT COUNT(*)::integer AS cnt, COALESCE(SUM(inv.total_amount), 0)::numeric(18,2)::text AS total_vnd
     FROM invoices inv
     JOIN sales_orders so ON so.id = inv.sales_order_id
     WHERE ${validInvoiceWhere}`,
    soParams,
  );
  const { rows: [voidedInPeriodStats] } = await client.query<{ cnt: number }>(
    `SELECT COUNT(*)::integer AS cnt
     FROM invoices inv
     JOIN sales_orders so ON so.id = inv.sales_order_id
     WHERE ${periodRangeClause('inv.issued_at', '$1', '$2', '$3')}
       AND inv.voided_at IS NOT NULL
       AND (CASE WHEN $3 THEN inv.voided_at <= $2 ELSE inv.voided_at < $2 END)
       ${soChannelClause}`,
    soParams,
  );
  const { rows: [grStats] } = await client.query<{ cnt: number }>(
    `SELECT COUNT(*)::integer AS cnt
     FROM goods_receipts gr
     WHERE ${periodRangeClause('gr.received_at', '$1', '$2', '$3')}`,
    [startTs, endBound, isOpen],
  );
  const { rows: [shpStats] } = await client.query<{ cnt: number }>(
    `SELECT COUNT(*)::integer AS cnt
     FROM shipments shp
     WHERE ${periodRangeClause('shp.dispatched_at', '$1', '$2', '$3')}`,
    [startTs, endBound, isOpen],
  );
  const { rows: orderBucketRows } = await client.query<{ bucket_key: string; wholesale: number; ecommerce: number; total: number }>(
    `SELECT
       to_char(date_trunc($${soParams.length + 1}, so.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS bucket_key,
       COUNT(*) FILTER (WHERE so.channel = 'WHOLESALE')::integer AS wholesale,
       COUNT(*) FILTER (WHERE so.channel = 'ECOMMERCE')::integer AS ecommerce,
       COUNT(*)::integer AS total
     FROM sales_orders so
     WHERE ${periodRangeClause('so.created_at', '$1', '$2', '$3')} ${soChannelClause}
     GROUP BY 1
     ORDER BY 1`,
    [...soParams, grain],
  );
  const { rows: channelRows } = await client.query<{ channel: string; cnt: number; total_vnd: string }>(
    `SELECT so.channel,
       COUNT(*)::integer AS cnt,
       COALESCE(SUM(inv.total_amount), 0)::numeric(18,2)::text AS total_vnd
     FROM invoices inv
     JOIN sales_orders so ON so.id = inv.sales_order_id
     WHERE ${validInvoiceWhere}
     GROUP BY so.channel`,
    soParams,
  );
  const { rows: [periodReturnStats] } = await client.query<{ total_returns: number; with_damaged: number }>(
    `SELECT
       COUNT(*)::integer AS total_returns,
       COUNT(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM sales_return_items sri WHERE sri.sales_return_id = sr.id AND sri.damaged_base_qty > 0
       ))::integer AS with_damaged
     FROM sales_returns sr
     WHERE ${periodRangeClause('sr.created_at', '$1', '$2', '$3')}`,
    [startTs, endBound, isOpen],
  );
  const { rows: [periodDamageStats] } = await client.query<{ total_damage: number }>(
    `SELECT COUNT(*)::integer AS total_damage
     FROM damage_records dmg
     WHERE ${periodRangeClause('dmg.created_at', '$1', '$2', '$3')}`,
    [startTs, endBound, isOpen],
  );
  const { rows: [currentQueue] } = await client.query<{
    pending_po_count: number;
    pending_damage_count: number;
    pending_return_write_off_count: number;
    blocked_order_count: number;
    mismatch_sku_count: number;
  }>(
    `WITH journal_by_sku AS (
       SELECT product_id,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'ON_HAND'), 0)::integer AS h,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RESERVED'), 0)::integer AS r,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'QUARANTINE'), 0)::integer AS q,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RETURNED_DAMAGED'), 0)::integer AS d
       FROM stock_movements
       GROUP BY product_id
     )
     SELECT
       (SELECT COUNT(*)::integer FROM purchase_orders
        WHERE status = 'PENDING_APPROVAL' AND approved_by IS NULL AND sent_at IS NULL) AS pending_po_count,
       (SELECT COUNT(*)::integer FROM damage_records WHERE status = 'QUARANTINED') AS pending_damage_count,
       (SELECT COUNT(*)::integer FROM (
         SELECT sr.id
         FROM sales_returns sr
         JOIN sales_return_items sri ON sri.sales_return_id = sr.id
         WHERE sr.damaged_written_off_at IS NULL
         GROUP BY sr.id
         HAVING COALESCE(SUM(sri.damaged_base_qty), 0) > 0
       ) pr) AS pending_return_write_off_count,
       (SELECT COUNT(DISTINCT soi.sales_order_id)::integer
        FROM sales_order_items soi
        JOIN sales_orders so ON so.id = soi.sales_order_id
        WHERE so.status IN ('CONFIRMED', 'PACKING')
          AND COALESCE((
            SELECT SUM(sm.qty_delta)::integer
            FROM stock_movements sm
            WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
          ), 0) < soi.base_qty) AS blocked_order_count,
       (SELECT COUNT(*)::integer
        FROM products p
        JOIN inventory_balances b ON b.product_id = p.id
        LEFT JOIN journal_by_sku j ON j.product_id = p.id
        WHERE b.on_hand_qty <> COALESCE(j.h, 0)
           OR b.reserved_qty <> COALESCE(j.r, 0)
           OR b.quarantine_qty <> COALESCE(j.q, 0)
           OR b.returned_damaged_qty <> COALESCE(j.d, 0)) AS mismatch_sku_count`,
  );
  const { rows: unitRows } = await client.query<{ base_unit: string; sku_count: number }>(
    `SELECT base_unit, COUNT(*)::integer AS sku_count
     FROM products
     GROUP BY base_unit
     ORDER BY CASE base_unit WHEN 'BOTTLE' THEN 1 WHEN 'PACK' THEN 2 ELSE 3 END, base_unit`,
  );
  const { rows: skuRows } = await client.query<{ sku: string; name: string; base_unit: string; is_active: boolean }>(
    `SELECT sku, name, base_unit, is_active FROM products ORDER BY is_active DESC, sku ASC`,
  );

  // Resolve single-unit or single-SKU scope for inventory flow chart (never mix units)
  const requestedSku = options.flowSku?.trim() || '';
  const matchedSku = skuRows.find(s => s.sku.toLowerCase() === requestedSku.toLowerCase());
  const requestedUnit = options.flowUnit?.trim() || '';
  const matchedUnit = unitRows.find(u => u.base_unit === requestedUnit);

  let selectedSku = '';
  let selectedUnit = matchedUnit?.base_unit ?? unitRows[0]?.base_unit ?? 'BOTTLE';
  let scopeLabel = selectedUnit;
  if (matchedSku) {
    selectedSku = matchedSku.sku;
    selectedUnit = matchedSku.base_unit;
    scopeLabel = `${matchedSku.sku} (${matchedSku.base_unit})`;
  }

  const flowQueryParams: unknown[] = [startTs, endBound, isOpen, grain];
  let flowFilterSql = '';
  if (selectedSku) {
    flowQueryParams.push(selectedSku);
    flowFilterSql = `AND lower(p.sku) = lower($5)`;
  } else {
    flowQueryParams.push(selectedUnit);
    flowFilterSql = `AND p.base_unit = $5`;
  }

  const { rows: flowBucketRows } = await client.query<{
    bucket_key: string;
    stock_in: number;
    return_restock: number;
    ship_out: number;
    write_off: number;
  }>(
    `SELECT
       to_char(date_trunc($4, m.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS bucket_key,
       COALESCE(SUM(m.qty_delta) FILTER (WHERE m.movement_type = 'STOCK_IN'), 0)::integer AS stock_in,
       COALESCE(SUM(m.qty_delta) FILTER (WHERE m.movement_type = 'RETURN_RESTOCK'), 0)::integer AS return_restock,
       COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.movement_type = 'SHIP_OUT'), 0)::integer AS ship_out,
       COALESCE(SUM(-m.qty_delta) FILTER (WHERE m.movement_type = 'WRITE_OFF'), 0)::integer AS write_off
     FROM stock_movements m
     JOIN products p ON p.id = m.product_id
     WHERE m.balance_bucket = 'ON_HAND'
       AND ${periodRangeClause('m.created_at', '$1', '$2', '$3')}
       ${flowFilterSql}
     GROUP BY 1
     ORDER BY 1`,
    flowQueryParams,
  );

  const buckets = buildBuckets(period.from, period.to, grain);
  const orderMap = new Map(orderBucketRows.map(r => [r.bucket_key, r]));
  const flowMap = new Map(flowBucketRows.map(r => [r.bucket_key, r]));

  const orderTrend: OrderTrendPoint[] = buckets.map(b => {
    const hit = orderMap.get(b.key);
    return {
      ...b,
      wholesale: hit?.wholesale ?? 0,
      ecommerce: hit?.ecommerce ?? 0,
      total: hit?.total ?? 0,
    };
  });

  const flowTrend: FlowTrendPoint[] = buckets.map(b => {
    const hit = flowMap.get(b.key);
    const stockIn = hit?.stock_in ?? 0;
    const returnRestock = hit?.return_restock ?? 0;
    const shipOut = hit?.ship_out ?? 0;
    const writeOff = hit?.write_off ?? 0;
    return {
      ...b,
      stockIn,
      returnRestock,
      inboundTotal: stockIn + returnRestock,
      shipOut,
      writeOff,
      outboundTotal: shipOut + writeOff,
    };
  });

  const wholesaleRow = channelRows.find(r => r.channel === 'WHOLESALE');
  const ecommerceRow = channelRows.find(r => r.channel === 'ECOMMERCE');
  const totalCents = Math.round(Number(invStats.total_vnd) * 100);
  const wholesaleCents = Math.round(Number(wholesaleRow?.total_vnd ?? 0) * 100);
  const ecommerceCents = Math.round(Number(ecommerceRow?.total_vnd ?? 0) * 100);

  return {
    readAt,
    period,
    grain,
    channel,
    kpis: {
      soTotal: soStats.total,
      soWholesale: soStats.wholesale,
      soEcommerce: soStats.ecommerce,
      invoiceValueVnd: invStats.total_vnd,
      invoiceCount: invStats.cnt,
      invoiceVoidedInPeriodCount: voidedInPeriodStats.cnt,
      grCount: grStats.cnt,
      shpCount: shpStats.cnt,
    },
    orderTrend,
    flowScope: {
      units: unitRows,
      skus: skuRows,
      selectedSku,
      selectedUnit,
      scopeLabel,
    },
    flowTrend,
    channelMix: {
      totalValueVnd: invStats.total_vnd,
      wholesaleValueVnd: wholesaleRow?.total_vnd ?? '0.00',
      wholesaleCount: wholesaleRow?.cnt ?? 0,
      wholesaleSharePct: totalCents > 0 ? Math.round((wholesaleCents / totalCents) * 1000) / 10 : null,
      ecommerceValueVnd: ecommerceRow?.total_vnd ?? '0.00',
      ecommerceCount: ecommerceRow?.cnt ?? 0,
      ecommerceSharePct: totalCents > 0 ? Math.round((ecommerceCents / totalCents) * 1000) / 10 : null,
    },
    periodExceptions: {
      returnCount: periodReturnStats.total_returns,
      returnWithDamagedCount: periodReturnStats.with_damaged,
      damageRecordCount: periodDamageStats.total_damage,
    },
    currentQueue: {
      pendingPoCount: currentQueue.pending_po_count,
      pendingDamageCount: currentQueue.pending_damage_count,
      pendingReturnWriteOffCount: currentQueue.pending_return_write_off_count,
      blockedOrderCount: currentQueue.blocked_order_count,
      mismatchSkuCount: currentQueue.mismatch_sku_count,
    },
  };
}

// ============================================================================
// 4. Report Drill-Down Queries (matching Executive KPIs & Charts 1:1)
// ============================================================================

export type ReportDrilldownMetric =
  | 'so'
  | 'invoice'
  | 'gr'
  | 'shp'
  | 'returns'
  | 'damage'
  | 'flow_in'
  | 'flow_out';

export type DrilldownRow = Record<string, unknown>;

export type ReportDrilldownResult = {
  metric: ReportDrilldownMetric;
  effectiveFrom: string;
  effectiveTo: string;
  total: number;
  totalAmountVnd: string | null;
  page: number;
  pageSize: number;
  rows: DrilldownRow[];
};

type DrilldownOptions = {
  metric: ReportDrilldownMetric;
  period: ResolvedPeriod;
  drillFrom?: string | null;
  drillTo?: string | null;
  channel?: ReportChannelFilter;
  flowUnit?: string | null;
  flowSku?: string | null;
  page?: number;
  pageSize?: number;
  referenceNow?: Date;
};

export async function getReportDrilldown(pool: Pool, options: DrilldownOptions): Promise<ReportDrilldownResult> {
  return withReadSnapshot(pool, (client, readAt) => readDrilldown(client, readAt, options), options.referenceNow);
}

async function readDrilldown(client: PoolClient, readAt: Date, options: DrilldownOptions): Promise<ReportDrilldownResult> {
  const { metric, period } = options;
  const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 20));
  const requestedPage = Math.max(1, options.page ?? 1);
  const channel: ReportChannelFilter =
    options.channel === 'WHOLESALE' || options.channel === 'ECOMMERCE' ? options.channel : '';

  const drillFrom = parseCalendarDate(options.drillFrom);
  const drillTo = parseCalendarDate(options.drillTo);
  const effectiveFrom =
    drillFrom && drillFrom >= period.from && drillFrom <= period.to
      ? drillFrom
      : period.from;
  const effectiveTo =
    drillTo && drillTo >= effectiveFrom && drillTo <= period.to
      ? drillTo
      : period.to;

  const todayVn = toVnDateString(readAt);
  const startTs = vnDayStartUtc(effectiveFrom);
  const isDrillOpen = effectiveTo === todayVn && period.isOpen;
  const endTs = isDrillOpen ? readAt : vnNextDayStartUtc(effectiveTo);
  const voidEndBound = getEffectiveEnd(period, readAt);
  const isPeriodOpen = period.isOpen;

  let total = 0;
  let totalAmountVnd: string | null = null;
  let rows: DrilldownRow[] = [];
  let safePage = requestedPage;

  if (metric === 'so') {
    const params: unknown[] = [startTs, endTs, isDrillOpen];
    const chanSql = channel ? 'AND so.channel = $4' : '';
    if (channel) params.push(channel);
    const where = `${periodRangeClause('so.created_at', '$1', '$2', '$3')} ${chanSql}`;

    const { rows: [cnt] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM sales_orders so WHERE ${where}`,
      params,
    );
    total = cnt.cnt;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT so.order_code, so.channel, so.external_order_ref, so.status,
         c.name AS customer_name, so.total_amount::text, so.created_at,
         inv.invoice_code, inv.status AS invoice_status, shp.shipment_code
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN invoices inv ON inv.sales_order_id = so.id
       LEFT JOIN shipments shp ON shp.sales_order_id = so.id
       WHERE ${where}
       ORDER BY so.created_at DESC, so.order_code DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset],
    );
    rows = list;
  } else if (metric === 'invoice') {
    // Note: invoice validity is always evaluated at the parent period's closing/readAt boundary!
    const params: unknown[] = [startTs, endTs, isDrillOpen, voidEndBound, isPeriodOpen];
    const chanSql = channel ? 'AND so.channel = $6' : '';
    if (channel) params.push(channel);
    const where = `
      ${periodRangeClause('inv.issued_at', '$1', '$2', '$3')}
      AND (inv.voided_at IS NULL OR (CASE WHEN $5 THEN inv.voided_at > $4 ELSE inv.voided_at >= $4 END))
      ${chanSql}
    `;

    const { rows: [agg] } = await client.query<{ cnt: number; total_vnd: string }>(
      `SELECT COUNT(*)::integer AS cnt, COALESCE(SUM(inv.total_amount), 0)::numeric(18,2)::text AS total_vnd
       FROM invoices inv
       JOIN sales_orders so ON so.id = inv.sales_order_id
       WHERE ${where}`,
      params,
    );
    total = agg.cnt;
    totalAmountVnd = agg.total_vnd;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT inv.invoice_code, inv.status, inv.total_amount::text, inv.issued_at, inv.voided_at,
         so.order_code, so.channel, c.name AS customer_name
       FROM invoices inv
       JOIN sales_orders so ON so.id = inv.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       WHERE ${where}
       ORDER BY inv.issued_at DESC, inv.invoice_code DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset],
    );
    rows = list;
  } else if (metric === 'gr') {
    const where = periodRangeClause('gr.received_at', '$1', '$2', '$3');
    const { rows: [cnt] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM goods_receipts gr WHERE ${where}`,
      [startTs, endTs, isDrillOpen],
    );
    total = cnt.cnt;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT gr.receipt_code, gr.received_at, po.po_code, s.name AS supplier_name,
         COUNT(gri.id)::integer AS line_count
       FROM goods_receipts gr
       JOIN purchase_orders po ON po.id = gr.purchase_order_id
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN goods_receipt_items gri ON gri.goods_receipt_id = gr.id
       WHERE ${where}
       GROUP BY gr.id, po.po_code, s.name
       ORDER BY gr.received_at DESC, gr.receipt_code DESC
       LIMIT $4 OFFSET $5`,
      [startTs, endTs, isDrillOpen, pageSize, offset],
    );
    rows = list;
  } else if (metric === 'shp') {
    const where = periodRangeClause('shp.dispatched_at', '$1', '$2', '$3');
    const { rows: [cnt] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM shipments shp WHERE ${where}`,
      [startTs, endTs, isDrillOpen],
    );
    total = cnt.cnt;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT shp.shipment_code, shp.dispatched_at, shp.carrier_method, shp.tracking_code,
         so.order_code, so.channel, c.name AS customer_name,
         COUNT(si.id)::integer AS line_count
       FROM shipments shp
       JOIN sales_orders so ON so.id = shp.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN shipment_items si ON si.shipment_id = shp.id
       WHERE ${where}
       GROUP BY shp.id, so.order_code, so.channel, c.name
       ORDER BY shp.dispatched_at DESC, shp.shipment_code DESC
       LIMIT $4 OFFSET $5`,
      [startTs, endTs, isDrillOpen, pageSize, offset],
    );
    rows = list;
  } else if (metric === 'returns') {
    const where = periodRangeClause('sr.created_at', '$1', '$2', '$3');
    const { rows: [cnt] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM sales_returns sr WHERE ${where}`,
      [startTs, endTs, isDrillOpen],
    );
    total = cnt.cnt;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT sr.return_code, sr.created_at, shp.shipment_code, so.order_code, c.name AS customer_name,
         COUNT(*) FILTER (WHERE sri.sellable_base_qty > 0)::integer AS sellable_lines,
         COUNT(*) FILTER (WHERE sri.damaged_base_qty > 0)::integer AS damaged_lines,
         sr.damaged_written_off_at
       FROM sales_returns sr
       JOIN shipments shp ON shp.id = sr.shipment_id
       JOIN sales_orders so ON so.id = shp.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
       WHERE ${where}
       GROUP BY sr.id, shp.shipment_code, so.order_code, c.name
       ORDER BY sr.created_at DESC, sr.return_code DESC
       LIMIT $4 OFFSET $5`,
      [startTs, endTs, isDrillOpen, pageSize, offset],
    );
    rows = list;
  } else if (metric === 'damage') {
    const where = periodRangeClause('dmg.created_at', '$1', '$2', '$3');
    const { rows: [cnt] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt FROM damage_records dmg WHERE ${where}`,
      [startTs, endTs, isDrillOpen],
    );
    total = cnt.cnt;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT dmg.damage_code, dmg.created_at, dmg.status, dmg.qty_base, dmg.reason,
         p.sku, p.name AS product_name, p.base_unit, dmg.resolved_at
       FROM damage_records dmg
       JOIN products p ON p.id = dmg.product_id
       WHERE ${where}
       ORDER BY dmg.created_at DESC, dmg.damage_code DESC
       LIMIT $4 OFFSET $5`,
      [startTs, endTs, isDrillOpen, pageSize, offset],
    );
    rows = list;
  } else {
    // flow_in | flow_out
    const types = metric === 'flow_in' ? ['STOCK_IN', 'RETURN_RESTOCK'] : ['SHIP_OUT', 'WRITE_OFF'];
    const params: unknown[] = [startTs, endTs, isDrillOpen, types];
    let scopeSql = '';
    if (options.flowSku?.trim()) {
      params.push(options.flowSku.trim());
      scopeSql = `AND lower(p.sku) = lower($5)`;
    } else if (options.flowUnit?.trim()) {
      params.push(options.flowUnit.trim());
      scopeSql = `AND p.base_unit = $5`;
    }

    const where = `
      m.balance_bucket = 'ON_HAND'
      AND m.movement_type = ANY($4::text[])
      AND ${periodRangeClause('m.created_at', '$1', '$2', '$3')}
      ${scopeSql}
    `;

    const { rows: [cnt] } = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       WHERE ${where}`,
      params,
    );
    total = cnt.cnt;
    safePage = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const offset = (safePage - 1) * pageSize;

    const { rows: list } = await client.query(
      `SELECT m.id, m.movement_type, m.qty_delta, m.ref_type, m.created_at,
         p.sku, p.name AS product_name, p.base_unit,
         gr.receipt_code, shp.shipment_code, dmg.damage_code, sr.return_code, so.order_code,
         u.full_name AS actor
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN users u ON u.id = m.created_by
       LEFT JOIN goods_receipts gr ON m.ref_type = 'GOODS_RECEIPT' AND gr.id = m.ref_id
       LEFT JOIN shipments shp ON m.ref_type = 'SHIPMENT' AND shp.id = m.ref_id
       LEFT JOIN damage_records dmg ON m.ref_type = 'DAMAGE_RECORD' AND dmg.id = m.ref_id
       LEFT JOIN sales_returns sr ON m.ref_type = 'SALES_RETURN' AND sr.id = m.ref_id
       LEFT JOIN sales_orders so ON m.ref_type = 'SALES_ORDER' AND so.id = m.ref_id
       WHERE ${where}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset],
    );
    rows = list;
  }

  return {
    metric,
    effectiveFrom,
    effectiveTo,
    total,
    totalAmountVnd,
    page: safePage,
    pageSize,
    rows,
  };
}

// ============================================================================
// 5. Inventory Ledger Report (Nhập-Xuất-Tồn) for /bao-cao?tab=ton-kho & CSV
// ============================================================================

export type InventoryLedgerRow = {
  id: string;
  sku: string;
  name: string;
  base_unit: string;
  is_active: boolean;
  opening_h: number;
  stock_in: number;
  return_restock: number;
  ship_out: number;
  write_off: number;
  closing_h: number;
  closing_h_check: number;
};

export type InventoryLedgerTotals = {
  base_unit: string;
  opening_h: number;
  stock_in: number;
  return_restock: number;
  ship_out: number;
  write_off: number;
  closing_h: number;
};

export type InventoryLedgerResult = {
  readAt: Date;
  period: ResolvedPeriod;
  total: number;
  hiddenZeroCount: number;
  page: number;
  pageSize: number;
  availableUnits: string[];
  singleUnit: string | null;
  totals: InventoryLedgerTotals | null;
  rows: InventoryLedgerRow[];
};

export async function getInventoryLedgerReport(
  pool: Pool,
  options: {
    period: ResolvedPeriod;
    q?: string | null;
    unit?: string | null;
    showZero?: boolean;
    page?: number;
    pageSize?: number;
    paginate?: boolean;
    referenceNow?: Date;
  },
): Promise<InventoryLedgerResult> {
  const { period } = options;
  const q = options.q?.trim().slice(0, 100) || '';
  const unit = options.unit?.trim() || '';
  const showZero = Boolean(options.showZero);
  const paginate = options.paginate ?? true;
  const pageSize = Math.max(1, Math.min(200, options.pageSize ?? 25));
  const requestedPage = Math.max(1, options.page ?? 1);

  return withReadSnapshot(
    pool,
    async (client, readAt) => {
      const endBound = getEffectiveEnd(period, readAt);
      const startTs = period.startInclusive;
      const isOpen = period.isOpen;

      const { rows: unitRows } = await client.query<{ base_unit: string }>(
        `SELECT base_unit FROM products
         GROUP BY base_unit
         ORDER BY CASE base_unit WHEN 'BOTTLE' THEN 1 WHEN 'PACK' THEN 2 ELSE 3 END, base_unit`,
      );
      const { rows: allRows } = await client.query<InventoryLedgerRow>(
        `WITH ledger AS (
           SELECT m.product_id,
             COALESCE(SUM(m.qty_delta) FILTER (WHERE m.created_at < $1), 0)::integer AS opening_h,
             COALESCE(SUM(m.qty_delta) FILTER (
               WHERE m.movement_type = 'STOCK_IN' AND ${periodRangeClause('m.created_at', '$1', '$2', '$3')}
             ), 0)::integer AS stock_in,
             COALESCE(SUM(m.qty_delta) FILTER (
               WHERE m.movement_type = 'RETURN_RESTOCK' AND ${periodRangeClause('m.created_at', '$1', '$2', '$3')}
             ), 0)::integer AS return_restock,
             COALESCE(SUM(-m.qty_delta) FILTER (
               WHERE m.movement_type = 'SHIP_OUT' AND ${periodRangeClause('m.created_at', '$1', '$2', '$3')}
             ), 0)::integer AS ship_out,
             COALESCE(SUM(-m.qty_delta) FILTER (
               WHERE m.movement_type = 'WRITE_OFF' AND ${periodRangeClause('m.created_at', '$1', '$2', '$3')}
             ), 0)::integer AS write_off,
             COALESCE(SUM(m.qty_delta) FILTER (
               WHERE CASE WHEN $3 THEN m.created_at <= $2 ELSE m.created_at < $2 END
             ), 0)::integer AS closing_h_check
           FROM stock_movements m
           WHERE m.balance_bucket = 'ON_HAND'
           GROUP BY m.product_id
         )
         SELECT p.id, p.sku, p.name, p.base_unit, p.is_active,
           COALESCE(l.opening_h, 0)::integer AS opening_h,
           COALESCE(l.stock_in, 0)::integer AS stock_in,
           COALESCE(l.return_restock, 0)::integer AS return_restock,
           COALESCE(l.ship_out, 0)::integer AS ship_out,
           COALESCE(l.write_off, 0)::integer AS write_off,
           (COALESCE(l.opening_h, 0) + COALESCE(l.stock_in, 0) + COALESCE(l.return_restock, 0)
             - COALESCE(l.ship_out, 0) - COALESCE(l.write_off, 0))::integer AS closing_h,
           COALESCE(l.closing_h_check, 0)::integer AS closing_h_check
         FROM products p
         LEFT JOIN ledger l ON l.product_id = p.id
         WHERE ($4 = '' OR strpos(lower(p.sku || ' ' || p.name), lower($4)) > 0)
           AND ($5 = '' OR p.base_unit = $5)
         ORDER BY p.sku ASC`,
        [startTs, endBound, isOpen, q, unit],
      );

      for (const row of allRows) {
        if (row.closing_h !== row.closing_h_check) {
          throw new Error(
            `Lỗi đối chiếu Nhập–Xuất–Tồn cho SKU ${row.sku}: công thức=${row.closing_h}, sổ kho=${row.closing_h_check}`,
          );
        }
      }

      const isZeroRow = (row: InventoryLedgerRow) =>
        row.opening_h === 0 &&
        row.stock_in === 0 &&
        row.return_restock === 0 &&
        row.ship_out === 0 &&
        row.write_off === 0 &&
        row.closing_h === 0;

      const zeroRowsCount = allRows.filter(isZeroRow).length;
      const filteredRows = showZero ? allRows : allRows.filter(row => !isZeroRow(row));
      const hiddenZeroCount = showZero ? 0 : zeroRowsCount;

      const distinctUnits = [...new Set(filteredRows.map(r => r.base_unit))];
      const singleUnit =
        unit && distinctUnits.length <= 1
          ? unit
          : distinctUnits.length === 1
            ? distinctUnits[0]
            : null;

      let totals: InventoryLedgerTotals | null = null;
      if (singleUnit && filteredRows.length > 0) {
        totals = filteredRows.reduce<InventoryLedgerTotals>(
          (acc, r) => ({
            base_unit: singleUnit,
            opening_h: acc.opening_h + r.opening_h,
            stock_in: acc.stock_in + r.stock_in,
            return_restock: acc.return_restock + r.return_restock,
            ship_out: acc.ship_out + r.ship_out,
            write_off: acc.write_off + r.write_off,
            closing_h: acc.closing_h + r.closing_h,
          }),
          {
            base_unit: singleUnit,
            opening_h: 0,
            stock_in: 0,
            return_restock: 0,
            ship_out: 0,
            write_off: 0,
            closing_h: 0,
          },
        );
      }

      const total = filteredRows.length;
      if (!paginate) {
        return {
          readAt,
          period,
          total,
          hiddenZeroCount,
          page: 1,
          pageSize: Math.max(1, total),
          availableUnits: unitRows.map(u => u.base_unit),
          singleUnit,
          totals,
          rows: filteredRows,
        };
      }

      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(requestedPage, totalPages);
      const offset = (safePage - 1) * pageSize;

      return {
        readAt,
        period,
        total,
        hiddenZeroCount,
        page: safePage,
        pageSize,
        availableUnits: unitRows.map(u => u.base_unit),
        singleUnit,
        totals,
        rows: filteredRows.slice(offset, offset + pageSize),
      };
    },
    options.referenceNow,
  );
}
