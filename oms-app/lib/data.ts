import 'server-only';
import type { PoolClient } from 'pg';
import { db } from './db';
import type { Role } from './roles';
import { damageUrl, orderUrl, poUrl, qty, returnUrl, unitLabel, type bucketLabels } from './format';
import { parseCalendarDate, vnDayStartUtc, vnNextDayStartUtc } from './reporting/period';

export type Product = {
  id: string;
  sku: string;
  name: string;
  base_unit: string;
  brand: string | null;
  is_active: boolean;
  reorder_point: number;
  on_hand: number;
  reserved: number;
  quarantine: number;
  returned_damaged: number;
  available: number;
  incoming: number;
  unit_name: string | null;
  unit_count: number;
  price: string | null;
  mismatch: boolean;
  latest_receipt: string | null;
};

const inventory = `SELECT p.id, p.sku, p.name, p.brand, p.is_active, p.base_unit, p.reorder_point,
  b.on_hand_qty AS on_hand, b.reserved_qty AS reserved, b.quarantine_qty AS quarantine,
  b.returned_damaged_qty AS returned_damaged, b.on_hand_qty - b.quarantine_qty - b.reserved_qty AS available,
  incoming.qty AS incoming, base.unit_name,
  (SELECT COUNT(*)::integer FROM product_units pu WHERE pu.product_id = p.id) AS unit_count,
  base.catalogue_price AS price, latest.receipt_code AS latest_receipt,
  (b.on_hand_qty <> journal.h OR b.reserved_qty <> journal.r OR b.quarantine_qty <> journal.q OR b.returned_damaged_qty <> journal.d) AS mismatch
FROM products p JOIN inventory_balances b ON b.product_id = p.id
LEFT JOIN LATERAL (SELECT unit_name, catalogue_price FROM product_units WHERE product_id = p.id AND base_qty_per_unit = 1
  ORDER BY (lower(unit_name) = CASE p.base_unit WHEN 'BOTTLE' THEN 'chai' WHEN 'PACK' THEN 'gói' ELSE 'đơn vị' END) DESC, unit_name LIMIT 1) base ON true
CROSS JOIN LATERAL (SELECT COALESCE(SUM(GREATEST(item.ordered_base_qty - COALESCE(received.qty, 0), 0)),0)::integer AS qty
  FROM purchase_order_items item JOIN product_units pu ON pu.id = item.product_unit_id
  JOIN purchase_orders po ON po.id = item.purchase_order_id
  LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) received ON true
  WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN','PARTIALLY_RECEIVED')) incoming
CROSS JOIN LATERAL (SELECT
  COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'ON_HAND'), 0) AS h,
  COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RESERVED'), 0) AS r,
  COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'QUARANTINE'), 0) AS q,
  COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RETURNED_DAMAGED'), 0) AS d
  FROM stock_movements WHERE product_id = p.id) journal
LEFT JOIN LATERAL (SELECT gr.receipt_code FROM goods_receipt_items gri
  JOIN product_units pu ON pu.id = gri.received_unit_id JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
  WHERE pu.product_id = p.id ORDER BY gr.received_at DESC, gr.receipt_code DESC LIMIT 1) latest ON true`;

export async function findProducts(search: string, includeInactive = false) {
  const { rows } = await db().query<Product>(
    `${inventory}
    WHERE (p.is_active OR $2) AND ($1 = '' OR strpos(lower(concat_ws(' ', p.sku, p.name, p.brand)), lower($1)) > 0) ORDER BY p.sku`,
    [search, includeInactive],
  );
  return rows;
}

type Movement = {
  id: string;
  movement_type: string;
  qty_delta: number;
  balance_bucket: keyof typeof bucketLabels;
  ref_type: string;
  sales_order_item_id: string | null;
  receipt_code: string | null;
  order_code: string | null;
  shipment_code: string | null;
  damage_code: string | null;
  return_code: string | null;
  actor: string;
  created_at: Date;
};

type Unit = { unit_name: string; base_qty_per_unit: number; catalogue_price: string };

export type ProductDamageLink = {
  damage_code: string;
  qty_base: number;
  reason: string;
  status: string;
  reported_by_name: string;
  approved_by_name: string | null;
  created_at: Date;
  resolved_at: Date | null;
};

export type ProductReturnLink = {
  return_code: string;
  shipment_code: string;
  order_code: string;
  sellable_qty: number;
  damaged_qty: number;
  damaged_written_off_at: Date | null;
  created_at: Date;
};

export type ProductOrderLink = {
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  status: string;
  customer_name: string;
  line_base_qty: number;
  reserved_line_qty: number;
  invoice_code: string | null;
  invoice_status: string | null;
  shipment_code: string | null;
  created_at: Date;
};

export type ProductPurchaseLink = {
  po_code: string;
  status: string;
  approved_by: string | null;
  sent_at: Date | null;
  closed_at: Date | null;
  supplier_name: string;
  ordered_qty: number;
  received_qty: number;
  undelivered_qty: number;
  incoming_qty: number;
};

export type ProductJournalFilter = {
  from?: string | null;
  to?: string | null;
  bucket?: string | null;
};

const VALID_BUCKETS = new Set<keyof typeof bucketLabels>([
  'ON_HAND',
  'RESERVED',
  'QUARANTINE',
  'RETURNED_DAMAGED',
]);

export async function getProduct(sku: string, journalFilter?: ProductJournalFilter) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [product] } = await client.query<Product>(`${inventory} WHERE lower(p.sku) = lower($1)`, [sku]);
    if (!product) {
      await client.query('COMMIT');
      return null;
    }
    const { rows: units } = await client.query<Unit>(
      'SELECT unit_name, base_qty_per_unit, catalogue_price FROM product_units WHERE product_id = $1 ORDER BY base_qty_per_unit, unit_name',
      [product.id],
    );

    const filterFrom = parseCalendarDate(journalFilter?.from);
    const filterTo = parseCalendarDate(journalFilter?.to);
    const rawBucket = journalFilter?.bucket?.trim() ?? '';
    const filterBucket = VALID_BUCKETS.has(rawBucket as keyof typeof bucketLabels)
      ? (rawBucket as keyof typeof bucketLabels)
      : null;

    const { rows: journalSumRows } = await client.query<{
      total_count: number;
      on_hand: number;
      reserved: number;
      quarantine: number;
      returned_damaged: number;
    }>(
      `SELECT
         COUNT(*)::integer AS total_count,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'ON_HAND'), 0)::integer AS on_hand,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RESERVED'), 0)::integer AS reserved,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'QUARANTINE'), 0)::integer AS quarantine,
         COALESCE(SUM(qty_delta) FILTER (WHERE balance_bucket = 'RETURNED_DAMAGED'), 0)::integer AS returned_damaged
       FROM stock_movements
       WHERE product_id = $1`,
      [product.id],
    );
    const movementParams: unknown[] = [product.id];
    const movementClauses = ['m.product_id = $1'];
    if (filterFrom) {
      movementParams.push(vnDayStartUtc(filterFrom));
      movementClauses.push(`m.created_at >= $${movementParams.length}`);
    }
    if (filterTo) {
      movementParams.push(vnNextDayStartUtc(filterTo));
      movementClauses.push(`m.created_at < $${movementParams.length}`);
    }
    if (filterBucket) {
      movementParams.push(filterBucket);
      movementClauses.push(`m.balance_bucket = $${movementParams.length}`);
    }
    const { rows: movements } = await client.query<Movement>(
      `SELECT m.id, m.movement_type, m.qty_delta, m.balance_bucket, m.ref_type, m.sales_order_item_id,
         gr.receipt_code, so.order_code, shp.shipment_code, dmg.damage_code, sr.return_code,
         u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN users u ON u.id = m.created_by
       LEFT JOIN goods_receipts gr ON m.ref_type = 'GOODS_RECEIPT' AND gr.id = m.ref_id
       LEFT JOIN sales_orders so ON m.ref_type = 'SALES_ORDER' AND so.id = m.ref_id
       LEFT JOIN shipments shp ON m.ref_type = 'SHIPMENT' AND shp.id = m.ref_id
       LEFT JOIN damage_records dmg ON m.ref_type = 'DAMAGE_RECORD' AND dmg.id = m.ref_id
       LEFT JOIN sales_returns sr ON m.ref_type = 'SALES_RETURN' AND sr.id = m.ref_id
       WHERE ${movementClauses.join(' AND ')}
       ORDER BY m.created_at DESC, m.id`,
      movementParams,
    );
    const journalSum = journalSumRows[0] ?? {
      total_count: 0,
      on_hand: 0,
      reserved: 0,
      quarantine: 0,
      returned_damaged: 0,
    };
    const { rows: orderLinks } = await client.query<ProductOrderLink>(
      `SELECT so.order_code, so.channel, so.external_order_ref, so.status, c.name AS customer_name,
         SUM(soi.base_qty)::integer AS line_base_qty,
         COALESCE(SUM(res.qty), 0)::integer AS reserved_line_qty,
         inv.invoice_code, inv.status AS invoice_status, shp.shipment_code, so.created_at
       FROM sales_order_items soi
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN sales_orders so ON so.id = soi.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN invoices inv ON inv.sales_order_id = so.id
       LEFT JOIN shipments shp ON shp.sales_order_id = so.id
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(sm.qty_delta), 0)::integer AS qty
         FROM stock_movements sm
         WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
       ) res ON true
       WHERE pu.product_id = $1
       GROUP BY so.id, c.name, inv.invoice_code, inv.status, shp.shipment_code
       ORDER BY so.created_at DESC, so.order_code DESC`,
      [product.id],
    );
    const { rows: purchaseLinks } = await client.query<ProductPurchaseLink>(
      `SELECT po.po_code, po.status, po.approved_by, po.sent_at, po.closed_at, s.name AS supplier_name,
         SUM(poi.ordered_base_qty)::integer AS ordered_qty,
         COALESCE(SUM(rec.qty), 0)::integer AS received_qty,
         GREATEST(SUM(poi.ordered_base_qty) - COALESCE(SUM(rec.qty), 0), 0)::integer AS undelivered_qty,
         CASE WHEN po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
           THEN GREATEST(SUM(poi.ordered_base_qty) - COALESCE(SUM(rec.qty), 0), 0)::integer
           ELSE 0 END AS incoming_qty
       FROM purchase_order_items poi
       JOIN product_units pu ON pu.id = poi.product_unit_id
       JOIN purchase_orders po ON po.id = poi.purchase_order_id
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN LATERAL (SELECT SUM(gri.received_base_qty) AS qty FROM goods_receipt_items gri WHERE gri.po_item_id = poi.id) rec ON true
       WHERE pu.product_id = $1
       GROUP BY po.id, s.name
       ORDER BY po.created_at DESC, po.po_code DESC`,
      [product.id],
    );
    const { rows: damageLinks } = await client.query<ProductDamageLink>(
      `SELECT dmg.damage_code, dmg.qty_base, dmg.reason, dmg.status,
         rep.full_name AS reported_by_name, app.full_name AS approved_by_name,
         dmg.created_at, dmg.resolved_at
       FROM damage_records dmg
       JOIN users rep ON rep.id = dmg.reported_by
       LEFT JOIN users app ON app.id = dmg.approved_by
       WHERE dmg.product_id = $1
       ORDER BY dmg.created_at DESC, dmg.damage_code DESC`,
      [product.id],
    );
    const { rows: returnLinks } = await client.query<ProductReturnLink>(
      `SELECT sr.return_code, shp.shipment_code, so.order_code,
         SUM(sri.sellable_base_qty)::integer AS sellable_qty,
         SUM(sri.damaged_base_qty)::integer AS damaged_qty,
         sr.damaged_written_off_at, sr.created_at
       FROM sales_return_items sri
       JOIN sales_returns sr ON sr.id = sri.sales_return_id
       JOIN shipments shp ON shp.id = sr.shipment_id
       JOIN sales_orders so ON so.id = shp.sales_order_id
       JOIN shipment_items si ON si.id = sri.shipment_item_id
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       WHERE pu.product_id = $1
       GROUP BY sr.id, shp.shipment_code, so.order_code
       ORDER BY sr.created_at DESC, sr.return_code DESC`,
      [product.id],
    );
    await client.query('COMMIT');
    return {
      ...product,
      units,
      movements,
      totalMovementCount: journalSum.total_count,
      journalTotals: {
        ON_HAND: journalSum.on_hand,
        RESERVED: journalSum.reserved,
        QUARANTINE: journalSum.quarantine,
        RETURNED_DAMAGED: journalSum.returned_damaged,
      },
      appliedJournalFilter: {
        from: filterFrom,
        to: filterTo,
        bucket: filterBucket,
      },
      orderLinks,
      purchaseLinks,
      damageLinks,
      returnLinks,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type RelatedDraftOrder = {
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  customer_name: string;
  sku: string;
  product_name: string;
  base_unit: string;
  demanded: number;
  available: number;
  shortage: number;
  order_ready: boolean;
};

async function findRelatedDraftOrders(client: PoolClient, productIds: string[]) {
  if (productIds.length === 0) return [];
  const { rows } = await client.query<RelatedDraftOrder>(
    `SELECT o.order_code, o.channel, o.external_order_ref, c.name AS customer_name,
       p.sku, p.name AS product_name, p.base_unit,
       SUM(soi.base_qty)::integer AS demanded,
       (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available,
       GREATEST(SUM(soi.base_qty) - (b.on_hand_qty - b.quarantine_qty - b.reserved_qty), 0)::integer AS shortage,
       NOT EXISTS (
         SELECT 1
         FROM sales_order_items all_soi
         JOIN product_units all_pu ON all_pu.id = all_soi.product_unit_id
         JOIN inventory_balances all_b ON all_b.product_id = all_pu.product_id
         WHERE all_soi.sales_order_id = o.id
         GROUP BY all_pu.product_id, all_b.on_hand_qty, all_b.quarantine_qty, all_b.reserved_qty
         HAVING SUM(all_soi.base_qty) > (all_b.on_hand_qty - all_b.quarantine_qty - all_b.reserved_qty)
       ) AS order_ready
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     JOIN sales_order_items soi ON soi.sales_order_id = o.id
     JOIN product_units pu ON pu.id = soi.product_unit_id
     JOIN products p ON p.id = pu.product_id
     JOIN inventory_balances b ON b.product_id = p.id
     WHERE o.status = 'DRAFT' AND p.id = ANY($1::uuid[])
     GROUP BY o.id, o.order_code, o.channel, o.external_order_ref, c.name, p.id, p.sku, p.name, p.base_unit, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
     ORDER BY order_ready DESC, o.created_at DESC, p.sku ASC`,
    [productIds],
  );
  return rows;
}

export type Receipt = { receipt_code: string; po_code: string; received_at: Date; supplier: string; item_count: number };
export async function listReceipts(limit: number) {
  const { rows } = await db().query<Receipt>(
    `SELECT gr.receipt_code, po.po_code, gr.received_at, s.name AS supplier, count(item.id)::integer AS item_count
    FROM goods_receipts gr JOIN purchase_orders po ON po.id = gr.purchase_order_id JOIN suppliers s ON s.id = po.supplier_id
    LEFT JOIN goods_receipt_items item ON item.goods_receipt_id = gr.id
    GROUP BY gr.id, po.po_code, s.name ORDER BY gr.received_at DESC, gr.receipt_code DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

type ReceiptLine = { id: string; product_id: string; sku: string; name: string; base_unit: string; unit_name: string; base_qty_per_unit_snapshot: number; input_qty: number; received_base_qty: number };
export async function getReceipt(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [header] } = await client.query<Receipt & { id: string; actor: string; note: string | null; po_status: string; po_approved_by: string | null; po_approved_by_name: string | null; po_sent_at: Date | null }>(
      `SELECT gr.id, gr.receipt_code, gr.received_at, gr.note,
         po.po_code, po.status AS po_status, po.approved_by AS po_approved_by, app_u.full_name AS po_approved_by_name, po.sent_at AS po_sent_at,
         s.name AS supplier, u.full_name AS actor
       FROM goods_receipts gr
       JOIN purchase_orders po ON po.id = gr.purchase_order_id
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN users u ON u.id = gr.received_by
       LEFT JOIN users app_u ON app_u.id = po.approved_by
       WHERE lower(gr.receipt_code) = lower($1)`,
      [code],
    );
    if (!header) {
      await client.query('COMMIT');
      return null;
    }
    const { rows: lines } = await client.query<ReceiptLine>(
      `SELECT item.id, p.id AS product_id, p.sku, p.name, p.base_unit, pu.unit_name, item.base_qty_per_unit_snapshot, item.input_qty, item.received_base_qty
       FROM goods_receipt_items item
       JOIN product_units pu ON pu.id = item.received_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE item.goods_receipt_id = $1
       ORDER BY p.sku, item.id`,
      [header.id],
    );
    const productIds = [...new Set(lines.filter(l => l.received_base_qty > 0).map(l => l.product_id))];
    const suggestedDrafts = await findRelatedDraftOrders(client, productIds);
    const reservationBlockedOrders = await queryReservationBlockedOrders(client, productIds);
    await client.query('COMMIT');
    return { ...header, lines, suggestedDrafts, reservationBlockedOrders };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type PurchaseOrderSummary = {
  id: string;
  po_code: string;
  status: string;
  approved_by: string | null;
  approved_by_name: string | null;
  created_by_name: string;
  supplier_name: string;
  reason: string | null;
  review_note: string | null;
  created_at: Date;
  sent_at: Date | null;
  closed_at: Date | null;
  line_count: number;
  ordered_total: number;
  received_total: number;
  undelivered_total: number;
  incoming_total: number;
  receipt_count: number;
};

export async function listPurchaseOrders() {
  const { rows } = await db().query<PurchaseOrderSummary>(
    `SELECT po.id, po.po_code, po.status, po.approved_by,
       app_u.full_name AS approved_by_name, cr_u.full_name AS created_by_name,
       s.name AS supplier_name, po.reason, po.review_note,
       po.created_at, po.sent_at, po.closed_at,
       count(DISTINCT poi.id)::integer AS line_count,
       COALESCE(SUM(poi.ordered_base_qty), 0)::integer AS ordered_total,
       COALESCE(SUM(rec.qty), 0)::integer AS received_total,
       GREATEST(COALESCE(SUM(poi.ordered_base_qty), 0) - COALESCE(SUM(rec.qty), 0), 0)::integer AS undelivered_total,
       CASE WHEN po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
         THEN GREATEST(COALESCE(SUM(poi.ordered_base_qty), 0) - COALESCE(SUM(rec.qty), 0), 0)::integer
         ELSE 0 END AS incoming_total,
       (SELECT count(*)::integer FROM goods_receipts gr WHERE gr.purchase_order_id = po.id) AS receipt_count
     FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id
     JOIN users cr_u ON cr_u.id = po.created_by
     LEFT JOIN users app_u ON app_u.id = po.approved_by
     LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
     LEFT JOIN LATERAL (SELECT SUM(gri.received_base_qty) AS qty FROM goods_receipt_items gri WHERE gri.po_item_id = poi.id) rec ON true
     GROUP BY po.id, app_u.full_name, cr_u.full_name, s.name
     ORDER BY po.created_at DESC, po.po_code DESC
     LIMIT 100`,
  );
  return rows;
}

export async function listPendingPurchaseApprovals() {
  const { rows } = await db().query<Pick<PurchaseOrderSummary,
    'id' | 'po_code' | 'supplier_name' | 'reason' | 'created_at' | 'line_count' | 'ordered_total'
  >>(
    `SELECT po.id, po.po_code, s.name AS supplier_name, po.reason, po.created_at,
       count(poi.id)::integer AS line_count, COALESCE(SUM(poi.ordered_base_qty), 0)::integer AS ordered_total
     FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
     WHERE po.status = 'PENDING_APPROVAL' AND po.approved_by IS NULL AND po.sent_at IS NULL
     GROUP BY po.id, s.name
     ORDER BY po.created_at ASC, po.po_code ASC`,
  );
  return rows;
}

export type SupplierOption = { id: string; name: string; contact_info: string | null };
export type PurchaseUnitOption = {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  base_unit: string;
  unit_name: string;
  base_qty_per_unit: number;
  on_hand: number;
  quarantine: number;
  reserved: number;
  available: number;
  reorder_point: number;
  incoming: number;
  draft_shortage: number;
};

export async function getPurchaseOrderFormOptions() {
  const [{ rows: suppliers }, { rows: units }] = await Promise.all([
    db().query<SupplierOption>('SELECT id, name, contact_info FROM suppliers ORDER BY name'),
    db().query<PurchaseUnitOption>(
      `SELECT pu.id, p.id AS product_id, p.sku, p.name AS product_name, p.base_unit,
         pu.unit_name, pu.base_qty_per_unit,
         b.on_hand_qty AS on_hand, b.quarantine_qty AS quarantine, b.reserved_qty AS reserved,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available,
         p.reorder_point,
         COALESCE((
           SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::integer
           FROM purchase_order_items item
           JOIN product_units ipu ON ipu.id = item.product_unit_id
           JOIN purchase_orders po ON po.id = item.purchase_order_id
           LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
           WHERE ipu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
         ), 0)::integer AS incoming,
         COALESCE((
           SELECT SUM(GREATEST(dem.demanded - (b.on_hand_qty - b.quarantine_qty - b.reserved_qty), 0))::integer
           FROM (
             SELECT SUM(soi.base_qty)::integer AS demanded
             FROM sales_orders o
             JOIN sales_order_items soi ON soi.sales_order_id = o.id
             JOIN product_units spu ON spu.id = soi.product_unit_id
             WHERE o.status = 'DRAFT' AND spu.product_id = p.id
             GROUP BY o.id
           ) dem
           WHERE dem.demanded > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
         ), 0)::integer AS draft_shortage
       FROM product_units pu
       JOIN products p ON p.id = pu.product_id
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.is_active = true
       ORDER BY p.sku, pu.base_qty_per_unit, pu.unit_name`,
    ),
  ]);
  return { suppliers, units };
}

export type PurchaseLine = {
  id: string;
  product_id: string;
  product_unit_id: string;
  sku: string;
  name: string;
  base_unit: string;
  unit_name: string;
  base_qty_per_unit_snapshot: number;
  input_qty: number;
  ordered: number;
  received: number;
  undelivered: number;
  incoming: number;
};

export type ReceivableUnitOption = {
  id: string;
  product_id: string;
  sku: string;
  unit_name: string;
  base_qty_per_unit: number;
};

export async function getPurchaseOrder(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [header] } = await client.query<{
      id: string;
      po_code: string;
      status: string;
      supplier_id: string;
      supplier: string;
      created_by_name: string;
      approved_by: string | null;
      approved_by_name: string | null;
      reason: string | null;
      review_note: string | null;
      created_at: Date;
      approved_at: Date | null;
      sent_at: Date | null;
      closed_at: Date | null;
    }>(
      `SELECT po.id, po.po_code, po.status, po.supplier_id, s.name AS supplier,
         cr_u.full_name AS created_by_name, po.approved_by, app_u.full_name AS approved_by_name,
         po.reason, po.review_note, po.created_at, po.approved_at, po.sent_at, po.closed_at
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN users cr_u ON cr_u.id = po.created_by
       LEFT JOIN users app_u ON app_u.id = po.approved_by
       WHERE lower(po.po_code) = lower($1)`,
      [code],
    );
    if (!header) {
      await client.query('COMMIT');
      return null;
    }

    const { rows: rawLines } = await client.query<{
      id: string;
      product_id: string;
      product_unit_id: string;
      sku: string;
      name: string;
      base_unit: string;
      unit_name: string;
      base_qty_per_unit_snapshot: number;
      input_qty: number;
      ordered: number;
      received: number;
    }>(
      `SELECT line.id, p.id AS product_id, line.product_unit_id, p.sku, p.name, p.base_unit,
         pu.unit_name, line.base_qty_per_unit_snapshot, line.input_qty,
         line.ordered_base_qty AS ordered,
         COALESCE((SELECT SUM(ri.received_base_qty) FROM goods_receipt_items ri WHERE ri.po_item_id = line.id), 0)::integer AS received
       FROM purchase_order_items line
       JOIN product_units pu ON line.product_unit_id = pu.id
       JOIN products p ON p.id = pu.product_id
       WHERE line.purchase_order_id = $1
       ORDER BY p.sku, line.id`,
      [header.id],
    );

    const activeIncoming = Boolean(header.sent_at && ['OPEN', 'PARTIALLY_RECEIVED'].includes(header.status));
    const lines: PurchaseLine[] = rawLines.map(line => {
      const undelivered = Math.max(0, line.ordered - line.received);
      return {
        ...line,
        undelivered,
        incoming: activeIncoming ? undelivered : 0,
      };
    });

    const { rows: receipts } = await client.query<{
      receipt_code: string;
      received_at: Date;
      actor: string;
      note: string | null;
      total_received: number;
    }>(
      `SELECT gr.receipt_code, gr.received_at, u.full_name AS actor, gr.note,
         COALESCE(SUM(gri.received_base_qty), 0)::integer AS total_received
       FROM goods_receipts gr
       JOIN users u ON u.id = gr.received_by
       LEFT JOIN goods_receipt_items gri ON gri.goods_receipt_id = gr.id
       WHERE gr.purchase_order_id = $1
       GROUP BY gr.id, u.full_name
       ORDER BY gr.received_at ASC, gr.receipt_code ASC`,
      [header.id],
    );

    const productIds = [...new Set(lines.map(l => l.product_id))];
    const { rows: receivableUnits } = productIds.length
      ? await client.query<ReceivableUnitOption>(
          `SELECT pu.id, pu.product_id, p.sku, pu.unit_name, pu.base_qty_per_unit
           FROM product_units pu
           JOIN products p ON p.id = pu.product_id
           WHERE pu.product_id = ANY($1::uuid[])
           ORDER BY p.sku, pu.base_qty_per_unit, pu.unit_name`,
          [productIds],
        )
      : { rows: [] as ReceivableUnitOption[] };

    const suggestedDrafts = await findRelatedDraftOrders(client, productIds);

    await client.query('COMMIT');
    return { ...header, lines, receipts, receivableUnits, suggestedDrafts };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type OrderSummary = {
  id: string;
  order_code: string;
  status: string;
  customer: string;
  channel: string;
  external_order_ref: string | null;
  total_amount: string;
  invoice_code: string | null;
  invoice_status: string | null;
  shipment_code: string | null;
  return_code: string | null;
  has_shortage: boolean;
  has_reservation_shortage: boolean;
  created_at: Date;
};

export async function listOrders(role: Role) {
  const { rows } = await db().query<OrderSummary>(
    `SELECT o.id, o.order_code, o.status, c.name AS customer, o.channel, o.external_order_ref, o.total_amount,
       inv.invoice_code, inv.status AS invoice_status, shp.shipment_code, sr.return_code,
       COALESCE(draft_check.has_shortage, false) AS has_shortage,
       COALESCE(res_check.has_reservation_shortage, false) AS has_reservation_shortage,
       o.created_at
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN invoices inv ON inv.sales_order_id = o.id
     LEFT JOIN shipments shp ON shp.sales_order_id = o.id
     LEFT JOIN sales_returns sr ON sr.shipment_id = shp.id
     LEFT JOIN LATERAL (
       SELECT EXISTS (
         SELECT 1
         FROM sales_order_items soi
         JOIN product_units pu ON pu.id = soi.product_unit_id
         JOIN inventory_balances b ON b.product_id = pu.product_id
         WHERE soi.sales_order_id = o.id
         GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
         HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
       ) AS has_shortage
     ) draft_check ON o.status = 'DRAFT'
     LEFT JOIN LATERAL (
       SELECT EXISTS (
         SELECT 1
         FROM sales_order_items soi
         WHERE soi.sales_order_id = o.id
           AND COALESCE((
             SELECT SUM(sm.qty_delta)::integer
             FROM stock_movements sm
             WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
           ), 0) < soi.base_qty
       ) AS has_reservation_shortage
     ) res_check ON o.status IN ('CONFIRMED', 'PACKING')
     WHERE NOT $1::boolean OR o.status IN ('CONFIRMED', 'PACKING')
     ORDER BY o.created_at DESC, o.order_code DESC
     LIMIT 50`,
    [role === 'WAREHOUSE'],
  );
  return rows;
}

export async function listDispatchedOrders() {
  const { rows } = await db().query<OrderSummary>(
    `SELECT o.id, o.order_code, o.status, c.name AS customer, o.channel, o.external_order_ref, o.total_amount,
       inv.invoice_code, inv.status AS invoice_status, shp.shipment_code, sr.return_code,
       false AS has_shortage, false AS has_reservation_shortage, o.created_at
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN invoices inv ON inv.sales_order_id = o.id
     LEFT JOIN shipments shp ON shp.sales_order_id = o.id
     LEFT JOIN sales_returns sr ON sr.shipment_id = shp.id
     WHERE o.status IN ('SHIPPED', 'COMPLETED', 'RETURNED')
     ORDER BY o.created_at DESC, o.order_code DESC
     LIMIT 30`,
  );
  return rows;
}

export type DraftShortageRow = {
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
  on_hand: number;
  quarantine: number;
  incoming: number;
};

export async function listShortageDrafts() {
  const { rows } = await db().query<DraftShortageRow>(
    `SELECT o.order_code, o.channel, o.external_order_ref, c.name AS customer,
       p.sku, p.name AS product_name, p.base_unit,
       SUM(soi.base_qty)::integer AS demanded,
       (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available,
       (SUM(soi.base_qty) - (b.on_hand_qty - b.quarantine_qty - b.reserved_qty))::integer AS shortage,
       b.on_hand_qty AS on_hand,
       b.quarantine_qty AS quarantine,
       COALESCE((
         SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::integer
         FROM purchase_order_items item
         JOIN product_units ipu ON ipu.id = item.product_unit_id
         JOIN purchase_orders po ON po.id = item.purchase_order_id
         LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
         WHERE ipu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
       ), 0)::integer AS incoming
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     JOIN sales_order_items soi ON soi.sales_order_id = o.id
     JOIN product_units pu ON pu.id = soi.product_unit_id
     JOIN products p ON p.id = pu.product_id
     JOIN inventory_balances b ON b.product_id = p.id
     WHERE o.status = 'DRAFT'
     GROUP BY o.id, o.order_code, o.channel, o.external_order_ref, c.name, p.id, p.sku, p.name, p.base_unit, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
     HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
     ORDER BY o.created_at DESC, p.sku ASC`,
  );
  return rows;
}

export type ReorderAlertRow = {
  sku: string;
  name: string;
  base_unit: string;
  on_hand: number;
  quarantine: number;
  reorder_point: number;
  incoming: number;
};

export async function listReorderAlerts() {
  const { rows } = await db().query<ReorderAlertRow>(
    `SELECT p.sku, p.name, p.base_unit, b.on_hand_qty AS on_hand, b.quarantine_qty AS quarantine, p.reorder_point,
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
  return rows;
}

export type CustomerOption = {
  id: string;
  name: string;
  phone: string | null;
  default_ship_to: string | null;
  default_bill_to: string | null;
};

export type SellableUnitOption = {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  base_unit: string;
  unit_name: string;
  base_qty_per_unit: number;
  catalogue_price: string;
  available: number;
};

export async function getOrderFormOptions() {
  const [{ rows: customers }, { rows: units }] = await Promise.all([
    db().query<CustomerOption>('SELECT id, name, phone, default_ship_to, default_bill_to FROM customers ORDER BY name'),
    db().query<SellableUnitOption>(
      `SELECT pu.id, p.id AS product_id, p.sku, p.name AS product_name, p.base_unit,
         pu.unit_name, pu.base_qty_per_unit, pu.catalogue_price,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available
       FROM product_units pu
       JOIN products p ON p.id = pu.product_id
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.is_active = true
       ORDER BY p.sku, pu.base_qty_per_unit, pu.unit_name`,
    ),
  ]);
  return { customers, units };
}

export async function getSalesOrder(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [order] } = await client.query<{
      id: string;
      order_code: string;
      channel: 'WHOLESALE' | 'ECOMMERCE';
      external_order_ref: string | null;
      customer_id: string;
      customer_name: string;
      ship_to_address: string;
      bill_to_address: string;
      status: string;
      total_amount: string;
      created_by_name: string;
      created_at: Date;
      confirmed_at: Date | null;
    }>(
      `SELECT o.id, o.order_code, o.channel, o.external_order_ref, o.customer_id, c.name AS customer_name,
         o.ship_to_address, o.bill_to_address, o.status, o.total_amount, u.full_name AS created_by_name,
         o.created_at, o.confirmed_at
       FROM sales_orders o
       JOIN customers c ON c.id = o.customer_id
       JOIN users u ON u.id = o.created_by
       WHERE lower(o.order_code) = lower($1)`,
      [code],
    );
    if (!order) {
      await client.query('COMMIT');
      return null;
    }

    const { rows: lines } = await client.query<{
      id: string;
      product_unit_id: string;
      product_id: string;
      sku: string;
      product_name: string;
      base_unit: string;
      unit_name: string;
      base_qty_per_unit_snapshot: number;
      input_qty: number;
      base_qty: number;
      price_per_input_unit: string;
      reserved_line_qty: number;
      available_now: number;
      on_hand_now: number;
      quarantine_now: number;
      reorder_point: number;
    }>(
      `SELECT soi.id, soi.product_unit_id, p.id AS product_id, p.sku, p.name AS product_name, p.base_unit,
         pu.unit_name, soi.base_qty_per_unit_snapshot, soi.input_qty, soi.base_qty, soi.price_per_input_unit,
         COALESCE((SELECT SUM(sm.qty_delta)::integer FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'), 0) AS reserved_line_qty,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available_now,
         b.on_hand_qty AS on_hand_now,
         b.quarantine_qty AS quarantine_now,
         p.reorder_point
       FROM sales_order_items soi
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE soi.sales_order_id = $1
       ORDER BY p.sku, soi.id`,
      [order.id],
    );

    const { rows: [invoice] } = await client.query<{
      id: string;
      invoice_code: string;
      status: string;
      total_amount: string;
      issued_at: Date;
      voided_at: Date | null;
    }>('SELECT id, invoice_code, status, total_amount, issued_at, voided_at FROM invoices WHERE sales_order_id = $1', [order.id]);

    const { rows: [shipment] } = await client.query<{
      id: string;
      shipment_code: string;
      carrier_method: string;
      tracking_code: string | null;
      dispatched_at: Date;
      dispatched_by_name: string;
    }>(
      `SELECT s.id, s.shipment_code, s.carrier_method, s.tracking_code, s.dispatched_at, u.full_name AS dispatched_by_name
       FROM shipments s
       JOIN users u ON u.id = s.dispatched_by
       WHERE s.sales_order_id = $1`,
      [order.id],
    );

    const { rows: [salesReturn] } = shipment
      ? await client.query<{
          id: string;
          return_code: string;
          created_at: Date;
          damaged_written_off_at: Date | null;
        }>(
          'SELECT id, return_code, created_at, damaged_written_off_at FROM sales_returns WHERE shipment_id = $1',
          [shipment.id],
        )
      : { rows: [] as Array<{ id: string; return_code: string; created_at: Date; damaged_written_off_at: Date | null }> };

    const { rows: releaseCauses } = await client.query<{
      sales_order_item_id: string;
      damage_code: string;
      reason: string;
      released_qty: number;
      created_at: Date;
    }>(
      `SELECT m.sales_order_item_id, dmg.damage_code, dmg.reason, (-m.qty_delta)::integer AS released_qty, m.created_at
       FROM stock_movements m
       JOIN damage_records dmg ON dmg.id = m.ref_id
       JOIN sales_order_items soi ON soi.id = m.sales_order_item_id
       WHERE soi.sales_order_id = $1
         AND m.ref_type = 'DAMAGE_RECORD'
         AND m.movement_type = 'RELEASE'
       ORDER BY m.created_at DESC, m.id DESC`,
      [order.id],
    );

    const { rows: movements } = await client.query<{
      id: string;
      sku: string;
      base_unit: string;
      movement_type: string;
      qty_delta: number;
      balance_bucket: keyof typeof bucketLabels;
      ref_type: string;
      ref_code: string;
      sales_order_item_id: string | null;
      actor: string;
      created_at: Date;
    }>(
      `SELECT m.id, p.sku, p.base_unit, m.movement_type, m.qty_delta, m.balance_bucket, m.ref_type,
         CASE m.ref_type
           WHEN 'SALES_ORDER' THEN $2
           WHEN 'SHIPMENT' THEN $3
           WHEN 'DAMAGE_RECORD' THEN COALESCE(dmg.damage_code, '')
           WHEN 'SALES_RETURN' THEN COALESCE(sr.return_code, '')
           ELSE ''
         END AS ref_code,
         m.sales_order_item_id,
         u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN users u ON u.id = m.created_by
       LEFT JOIN damage_records dmg ON m.ref_type = 'DAMAGE_RECORD' AND dmg.id = m.ref_id
       LEFT JOIN sales_returns sr ON m.ref_type = 'SALES_RETURN' AND sr.id = m.ref_id
       WHERE (m.ref_type = 'SALES_ORDER' AND m.ref_id = $1)
          OR ($4::uuid IS NOT NULL AND m.ref_type = 'SHIPMENT' AND m.ref_id = $4)
          OR (m.ref_type = 'DAMAGE_RECORD' AND m.sales_order_item_id IN (
            SELECT id FROM sales_order_items WHERE sales_order_id = $1
          ))
          OR ($5::uuid IS NOT NULL AND m.ref_type = 'SALES_RETURN' AND m.ref_id = $5)
       ORDER BY m.created_at DESC, m.id`,
      [order.id, order.order_code, shipment?.shipment_code ?? '', shipment?.id ?? null, salesReturn?.id ?? null],
    );

    await client.query('COMMIT');

    const skuShortages: Array<{ sku: string; name: string; baseUnit: string; demanded: number; available: number; shortage: number }> = [];
    if (order.status === 'DRAFT') {
      const grouped = new Map<string, { sku: string; name: string; baseUnit: string; demanded: number; available: number }>();
      for (const line of lines) {
        const entry = grouped.get(line.product_id);
        if (entry) entry.demanded += line.base_qty;
        else grouped.set(line.product_id, { sku: line.sku, name: line.product_name, baseUnit: line.base_unit, demanded: line.base_qty, available: line.available_now });
      }
      for (const item of grouped.values()) {
        if (item.demanded > item.available) {
          skuShortages.push({ ...item, shortage: item.demanded - item.available });
        }
      }
    }

    const reservationShortages =
      order.status === 'CONFIRMED' || order.status === 'PACKING'
        ? lines
            .filter(l => l.reserved_line_qty < l.base_qty)
            .map(l => ({
              lineId: l.id,
              sku: l.sku,
              productName: l.product_name,
              baseUnit: l.base_unit,
              baseQty: l.base_qty,
              reservedQty: l.reserved_line_qty,
              shortageQty: l.base_qty - l.reserved_line_qty,
              availableNow: l.available_now,
              causes: releaseCauses.filter(c => c.sales_order_item_id === l.id),
            }))
        : [];

    return {
      ...order,
      lines,
      skuShortages,
      reservationShortages,
      invoice: invoice ?? null,
      shipment: shipment ?? null,
      salesReturn: salesReturn ?? null,
      movements,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function getInvoice(code: string) {
  const { rows: [invoice] } = await db().query<{
    id: string;
    invoice_code: string;
    status: string;
    total_amount: string;
    issued_at: Date;
    voided_at: Date | null;
    sales_order_id: string;
    order_code: string;
    order_status: string;
    order_created_at: Date;
    channel: string;
    external_order_ref: string | null;
    customer_name: string;
    customer_phone: string | null;
    ship_to_address: string;
    bill_to_address: string;
    shipment_code: string | null;
  }>(
    `SELECT inv.id, inv.invoice_code, inv.status, inv.total_amount, inv.issued_at, inv.voided_at,
       so.id AS sales_order_id, so.order_code, so.status AS order_status, so.created_at AS order_created_at,
       so.channel, so.external_order_ref,
       c.name AS customer_name, c.phone AS customer_phone, so.ship_to_address, so.bill_to_address, shp.shipment_code
     FROM invoices inv
     JOIN sales_orders so ON so.id = inv.sales_order_id
     JOIN customers c ON c.id = so.customer_id
     LEFT JOIN shipments shp ON shp.sales_order_id = so.id
     WHERE lower(inv.invoice_code) = lower($1)`,
    [code],
  );
  if (!invoice) return null;

  const { rows: lines } = await db().query<{
    id: string;
    sku: string;
    product_name: string;
    base_unit: string;
    unit_name: string;
    base_qty_per_unit_snapshot: number;
    input_qty: number;
    base_qty: number;
    price_per_input_unit: string;
  }>(
    `SELECT soi.id, p.sku, p.name AS product_name, p.base_unit, pu.unit_name,
       soi.base_qty_per_unit_snapshot, soi.input_qty, soi.base_qty, soi.price_per_input_unit
     FROM sales_order_items soi
     JOIN product_units pu ON pu.id = soi.product_unit_id
     JOIN products p ON p.id = pu.product_id
     WHERE soi.sales_order_id = $1
     ORDER BY p.sku, soi.id`,
    [invoice.sales_order_id],
  );

  return { ...invoice, lines };
}

export async function getShipment(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [shipment] } = await client.query<{
      id: string;
      shipment_code: string;
      carrier_method: string;
      tracking_code: string | null;
      dispatched_at: Date;
      dispatched_by_name: string;
      sales_order_id: string;
      order_code: string;
      order_status: string;
      order_created_at: Date;
      order_confirmed_at: Date | null;
      order_created_by_name: string;
      channel: string;
      external_order_ref: string | null;
      customer_name: string;
      ship_to_address: string;
      bill_to_address: string;
      invoice_code: string | null;
    }>(
      `SELECT s.id, s.shipment_code, s.carrier_method, s.tracking_code, s.dispatched_at, u.full_name AS dispatched_by_name,
         so.id AS sales_order_id, so.order_code, so.status AS order_status, so.created_at AS order_created_at,
         so.confirmed_at AS order_confirmed_at, cr_u.full_name AS order_created_by_name,
         so.channel, so.external_order_ref,
         c.name AS customer_name, so.ship_to_address, so.bill_to_address, inv.invoice_code
       FROM shipments s
       JOIN users u ON u.id = s.dispatched_by
       JOIN sales_orders so ON so.id = s.sales_order_id
       JOIN users cr_u ON cr_u.id = so.created_by
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN invoices inv ON inv.sales_order_id = so.id
       WHERE lower(s.shipment_code) = lower($1)`,
      [code],
    );
    if (!shipment) {
      await client.query('COMMIT');
      return null;
    }

    const { rows: lines } = await client.query<{
      id: string;
      sales_order_item_id: string;
      sku: string;
      product_name: string;
      base_unit: string;
      unit_name: string;
      base_qty_per_unit_snapshot: number;
      input_qty: number;
      shipped_base_qty: number;
      on_hand_now: number;
      quarantine_now: number;
      reorder_point: number;
    }>(
      `SELECT si.id, si.sales_order_item_id, p.sku, p.name AS product_name, p.base_unit,
         pu.unit_name, soi.base_qty_per_unit_snapshot, soi.input_qty, si.shipped_base_qty,
         b.on_hand_qty AS on_hand_now, b.quarantine_qty AS quarantine_now, p.reorder_point
       FROM shipment_items si
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE si.shipment_id = $1
       ORDER BY p.sku, si.id`,
      [shipment.id],
    );

    const { rows: movements } = await client.query<{
      id: string;
      sku: string;
      base_unit: string;
      movement_type: string;
      qty_delta: number;
      balance_bucket: keyof typeof bucketLabels;
      actor: string;
      created_at: Date;
    }>(
      `SELECT m.id, p.sku, p.base_unit, m.movement_type, m.qty_delta, m.balance_bucket,
         u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN users u ON u.id = m.created_by
       WHERE m.ref_type = 'SHIPMENT' AND m.ref_id = $1
       ORDER BY p.sku, m.balance_bucket, m.id`,
      [shipment.id],
    );

    const { rows: [salesReturn] } = await client.query<{
      id: string;
      return_code: string;
      created_at: Date;
      processed_by_name: string;
      damaged_written_off_at: Date | null;
      total_sellable: number;
      total_damaged: number;
    }>(
      `SELECT sr.id, sr.return_code, sr.created_at, u.full_name AS processed_by_name,
         sr.damaged_written_off_at,
         COALESCE(SUM(sri.sellable_base_qty), 0)::integer AS total_sellable,
         COALESCE(SUM(sri.damaged_base_qty), 0)::integer AS total_damaged
       FROM sales_returns sr
       JOIN users u ON u.id = sr.processed_by
       LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
       WHERE sr.shipment_id = $1
       GROUP BY sr.id, u.full_name`,
      [shipment.id],
    );

    await client.query('COMMIT');
    return { ...shipment, lines, movements, salesReturn: salesReturn ?? null };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type DamageFormOption = {
  id: string;
  sku: string;
  name: string;
  base_unit: string;
  on_hand: number;
  reserved: number;
  quarantine: number;
  available: number;
  max_quarantine: number;
};

export async function getDamageFormOptions() {
  const { rows } = await db().query<DamageFormOption>(
    `SELECT p.id, p.sku, p.name, p.base_unit,
       b.on_hand_qty AS on_hand,
       b.reserved_qty AS reserved,
       b.quarantine_qty AS quarantine,
       (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available,
       (b.on_hand_qty - b.quarantine_qty)::integer AS max_quarantine
     FROM products p
     JOIN inventory_balances b ON b.product_id = p.id
     WHERE p.is_active = true
     ORDER BY p.sku`,
  );
  return rows;
}

export type DamageRecordSummary = {
  id: string;
  damage_code: string;
  sku: string;
  product_name: string;
  base_unit: string;
  qty_base: number;
  reason: string;
  status: string;
  reported_by_name: string;
  approved_by_name: string | null;
  created_at: Date;
  resolved_at: Date | null;
  affected_orders: number;
};

export async function listDamageRecords() {
  const { rows } = await db().query<DamageRecordSummary>(
    `SELECT dmg.id, dmg.damage_code, p.sku, p.name AS product_name, p.base_unit,
       dmg.qty_base, dmg.reason, dmg.status,
       rep.full_name AS reported_by_name, app.full_name AS approved_by_name,
       dmg.created_at, dmg.resolved_at,
       (SELECT count(DISTINCT soi.sales_order_id)::integer
        FROM stock_movements m
        JOIN sales_order_items soi ON soi.id = m.sales_order_item_id
        WHERE m.ref_type = 'DAMAGE_RECORD' AND m.ref_id = dmg.id AND m.movement_type = 'RELEASE') AS affected_orders
     FROM damage_records dmg
     JOIN products p ON p.id = dmg.product_id
     JOIN users rep ON rep.id = dmg.reported_by
     LEFT JOIN users app ON app.id = dmg.approved_by
     ORDER BY dmg.created_at DESC, dmg.damage_code DESC
     LIMIT 100`,
  );
  return rows;
}

export async function getDamageRecord(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [record] } = await client.query<{
      id: string;
      damage_code: string;
      product_id: string;
      sku: string;
      product_name: string;
      base_unit: string;
      qty_base: number;
      reason: string;
      status: string;
      resolution_note: string | null;
      reported_by_name: string;
      approved_by_name: string | null;
      created_at: Date;
      resolved_at: Date | null;
      on_hand: number;
      reserved: number;
      quarantine: number;
      returned_damaged: number;
      available: number;
    }>(
      `SELECT dmg.id, dmg.damage_code, dmg.product_id, p.sku, p.name AS product_name, p.base_unit,
         dmg.qty_base, dmg.reason, dmg.status, dmg.resolution_note,
         rep.full_name AS reported_by_name, app.full_name AS approved_by_name,
         dmg.created_at, dmg.resolved_at,
         b.on_hand_qty AS on_hand, b.reserved_qty AS reserved,
         b.quarantine_qty AS quarantine, b.returned_damaged_qty AS returned_damaged,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS available
       FROM damage_records dmg
       JOIN products p ON p.id = dmg.product_id
       JOIN inventory_balances b ON b.product_id = p.id
       JOIN users rep ON rep.id = dmg.reported_by
       LEFT JOIN users app ON app.id = dmg.approved_by
       WHERE lower(dmg.damage_code) = lower($1)`,
      [code],
    );
    if (!record) {
      await client.query('COMMIT');
      return null;
    }

    const { rows: affectedLines } = await client.query<{
      sales_order_item_id: string;
      order_code: string;
      order_status: string;
      customer_name: string;
      ordered_base_qty: number;
      released_by_damage: number;
      current_reserved_qty: number;
      shortage_now: number | null;
    }>(
      `SELECT soi.id AS sales_order_item_id, so.order_code, so.status AS order_status,
         c.name AS customer_name, soi.base_qty AS ordered_base_qty,
         SUM(-m.qty_delta)::integer AS released_by_damage,
         COALESCE((
           SELECT SUM(sm.qty_delta)::integer
           FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
         ), 0) AS current_reserved_qty,
         CASE WHEN so.status IN ('CONFIRMED', 'PACKING') THEN GREATEST(soi.base_qty - COALESCE((
           SELECT SUM(sm.qty_delta)::integer
           FROM stock_movements sm
           WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
         ), 0), 0)::integer END AS shortage_now
       FROM stock_movements m
       JOIN sales_order_items soi ON soi.id = m.sales_order_item_id
       JOIN sales_orders so ON so.id = soi.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       WHERE m.ref_type = 'DAMAGE_RECORD' AND m.ref_id = $1 AND m.movement_type = 'RELEASE'
       GROUP BY soi.id, so.order_code, so.status, c.name, soi.base_qty
       ORDER BY so.order_code, soi.id`,
      [record.id],
    );

    const { rows: movements } = await client.query<{
      id: string;
      movement_type: string;
      qty_delta: number;
      balance_bucket: keyof typeof bucketLabels;
      sales_order_item_id: string | null;
      order_code: string | null;
      actor: string;
      created_at: Date;
    }>(
      `SELECT m.id, m.movement_type, m.qty_delta, m.balance_bucket, m.sales_order_item_id,
         so.order_code, u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN users u ON u.id = m.created_by
       LEFT JOIN sales_order_items soi ON soi.id = m.sales_order_item_id
       LEFT JOIN sales_orders so ON so.id = soi.sales_order_id
       WHERE m.ref_type = 'DAMAGE_RECORD' AND m.ref_id = $1
       ORDER BY m.created_at ASC, m.id ASC`,
      [record.id],
    );

    await client.query('COMMIT');
    return { ...record, affectedLines, movements };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type SalesReturnSummary = {
  id: string;
  return_code: string;
  shipment_code: string;
  order_code: string;
  customer_name: string;
  processed_by_name: string;
  created_at: Date;
  total_sellable: number;
  total_damaged: number;
  damaged_written_off_at: Date | null;
  damaged_written_off_by_name: string | null;
};

export async function listSalesReturns() {
  const { rows } = await db().query<SalesReturnSummary>(
    `SELECT sr.id, sr.return_code, shp.shipment_code, so.order_code, c.name AS customer_name,
       proc_u.full_name AS processed_by_name, sr.created_at,
       COALESCE(SUM(sri.sellable_base_qty), 0)::integer AS total_sellable,
       COALESCE(SUM(sri.damaged_base_qty), 0)::integer AS total_damaged,
       sr.damaged_written_off_at,
       wo_u.full_name AS damaged_written_off_by_name
     FROM sales_returns sr
     JOIN shipments shp ON shp.id = sr.shipment_id
     JOIN sales_orders so ON so.id = shp.sales_order_id
     JOIN customers c ON c.id = so.customer_id
     JOIN users proc_u ON proc_u.id = sr.processed_by
     LEFT JOIN users wo_u ON wo_u.id = sr.damaged_written_off_by
     LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
     GROUP BY sr.id, shp.shipment_code, so.order_code, c.name, proc_u.full_name, wo_u.full_name
     ORDER BY sr.created_at DESC, sr.return_code DESC
     LIMIT 100`,
  );
  return rows;
}

export async function getSalesReturn(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [header] } = await client.query<{
      id: string;
      return_code: string;
      status: string;
      note: string | null;
      created_at: Date;
      processed_by_name: string;
      shipment_id: string;
      shipment_code: string;
      sales_order_id: string;
      order_code: string;
      order_status: string;
      channel: string;
      external_order_ref: string | null;
      customer_name: string;
      invoice_code: string | null;
      invoice_status: string | null;
      invoice_total: string | null;
      damaged_written_off_at: Date | null;
      damaged_written_off_by_name: string | null;
      damaged_write_off_note: string | null;
    }>(
      `SELECT sr.id, sr.return_code, sr.status, sr.note, sr.created_at,
         proc_u.full_name AS processed_by_name,
         shp.id AS shipment_id, shp.shipment_code,
         so.id AS sales_order_id, so.order_code, so.status AS order_status,
         so.channel, so.external_order_ref, c.name AS customer_name,
         inv.invoice_code, inv.status AS invoice_status, inv.total_amount AS invoice_total,
         sr.damaged_written_off_at, wo_u.full_name AS damaged_written_off_by_name,
         sr.damaged_write_off_note
       FROM sales_returns sr
       JOIN users proc_u ON proc_u.id = sr.processed_by
       LEFT JOIN users wo_u ON wo_u.id = sr.damaged_written_off_by
       JOIN shipments shp ON shp.id = sr.shipment_id
       JOIN sales_orders so ON so.id = shp.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN invoices inv ON inv.sales_order_id = so.id
       WHERE lower(sr.return_code) = lower($1)`,
      [code],
    );
    if (!header) {
      await client.query('COMMIT');
      return null;
    }

    const { rows: lines } = await client.query<{
      id: string;
      shipment_item_id: string;
      sales_order_item_id: string;
      sku: string;
      product_name: string;
      base_unit: string;
      shipped_base_qty: number;
      sellable_base_qty: number;
      damaged_base_qty: number;
      reason: string | null;
    }>(
      `SELECT sri.id, sri.shipment_item_id, si.sales_order_item_id,
         p.sku, p.name AS product_name, p.base_unit, si.shipped_base_qty,
         sri.sellable_base_qty, sri.damaged_base_qty, sri.reason
       FROM sales_return_items sri
       JOIN shipment_items si ON si.id = sri.shipment_item_id
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE sri.sales_return_id = $1
       ORDER BY p.sku, sri.id`,
      [header.id],
    );

    const { rows: damagedSummaryBySku } = await client.query<{
      product_id: string;
      sku: string;
      product_name: string;
      base_unit: string;
      damaged_on_return: number;
      written_off_on_return: number;
      remaining_on_return: number;
      sku_returned_damaged_now: number;
      sku_on_hand_now: number;
      sku_available_now: number;
    }>(
      `SELECT p.id AS product_id, p.sku, p.name AS product_name, p.base_unit,
         SUM(sri.damaged_base_qty)::integer AS damaged_on_return,
         COALESCE((
           SELECT SUM(-m.qty_delta)::integer
           FROM stock_movements m
           WHERE m.ref_type = 'SALES_RETURN' AND m.ref_id = $1
             AND m.product_id = p.id AND m.movement_type = 'WRITE_OFF'
             AND m.balance_bucket = 'RETURNED_DAMAGED'
         ), 0) AS written_off_on_return,
         GREATEST(SUM(sri.damaged_base_qty)::integer - COALESCE((
           SELECT SUM(-m.qty_delta)::integer
           FROM stock_movements m
           WHERE m.ref_type = 'SALES_RETURN' AND m.ref_id = $1
             AND m.product_id = p.id AND m.movement_type = 'WRITE_OFF'
             AND m.balance_bucket = 'RETURNED_DAMAGED'
         ), 0), 0)::integer AS remaining_on_return,
         b.returned_damaged_qty AS sku_returned_damaged_now,
         b.on_hand_qty AS sku_on_hand_now,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)::integer AS sku_available_now
       FROM sales_return_items sri
       JOIN shipment_items si ON si.id = sri.shipment_item_id
       JOIN sales_order_items soi ON soi.id = si.sales_order_item_id
       JOIN product_units pu ON pu.id = soi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE sri.sales_return_id = $1 AND sri.damaged_base_qty > 0
       GROUP BY p.id, p.sku, p.name, p.base_unit, b.returned_damaged_qty, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
       ORDER BY p.sku`,
      [header.id],
    );

    const { rows: movements } = await client.query<{
      id: string;
      sku: string;
      base_unit: string;
      movement_type: string;
      qty_delta: number;
      balance_bucket: keyof typeof bucketLabels;
      actor: string;
      created_at: Date;
    }>(
      `SELECT m.id, p.sku, p.base_unit, m.movement_type, m.qty_delta, m.balance_bucket,
         u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN users u ON u.id = m.created_by
       WHERE m.ref_type = 'SALES_RETURN' AND m.ref_id = $1
       ORDER BY m.created_at ASC, m.id ASC`,
      [header.id],
    );

    await client.query('COMMIT');
    return { ...header, lines, damagedSummaryBySku, movements };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export type BlockedOrderLineRow = {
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

async function queryReservationBlockedOrders(
  executor: Pick<PoolClient, 'query'>,
  productIds?: string[],
): Promise<BlockedOrderLineRow[]> {
  if (productIds && productIds.length === 0) return [];
  const filterByProducts = Boolean(productIds);
  const { rows } = await executor.query<BlockedOrderLineRow>(
    `SELECT so.order_code, so.status AS order_status, soi.id AS sales_order_item_id,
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
       ${filterByProducts ? 'AND p.id = ANY($1::uuid[])' : ''}
     ORDER BY so.confirmed_at ASC NULLS LAST, so.order_code ASC, p.sku ASC, soi.id ASC`,
    filterByProducts ? [productIds] : [],
  );
  return rows;
}

export async function listReservationBlockedOrders() {
  return queryReservationBlockedOrders(db());
}

export type PendingExceptionQueue = {
  pendingDamageRecords: DamageRecordSummary[];
  pendingReturnWriteOffs: SalesReturnSummary[];
};

export async function listPendingExceptionApprovals(): Promise<PendingExceptionQueue> {
  const [{ rows: pendingDamageRecords }, { rows: pendingReturnWriteOffs }] = await Promise.all([
    db().query<DamageRecordSummary>(
      `SELECT dmg.id, dmg.damage_code, p.sku, p.name AS product_name, p.base_unit,
         dmg.qty_base, dmg.reason, dmg.status,
         rep.full_name AS reported_by_name, app.full_name AS approved_by_name,
         dmg.created_at, dmg.resolved_at,
         (SELECT count(DISTINCT soi.sales_order_id)::integer
          FROM stock_movements m
          JOIN sales_order_items soi ON soi.id = m.sales_order_item_id
          WHERE m.ref_type = 'DAMAGE_RECORD' AND m.ref_id = dmg.id AND m.movement_type = 'RELEASE') AS affected_orders
       FROM damage_records dmg
       JOIN products p ON p.id = dmg.product_id
       JOIN users rep ON rep.id = dmg.reported_by
       LEFT JOIN users app ON app.id = dmg.approved_by
       WHERE dmg.status = 'QUARANTINED'
       ORDER BY dmg.created_at ASC, dmg.damage_code ASC`,
    ),
    db().query<SalesReturnSummary>(
      `SELECT sr.id, sr.return_code, shp.shipment_code, so.order_code, c.name AS customer_name,
         proc_u.full_name AS processed_by_name, sr.created_at,
         COALESCE(SUM(sri.sellable_base_qty), 0)::integer AS total_sellable,
         COALESCE(SUM(sri.damaged_base_qty), 0)::integer AS total_damaged,
         sr.damaged_written_off_at,
         NULL::text AS damaged_written_off_by_name
       FROM sales_returns sr
       JOIN shipments shp ON shp.id = sr.shipment_id
       JOIN sales_orders so ON so.id = shp.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       JOIN users proc_u ON proc_u.id = sr.processed_by
       JOIN sales_return_items sri ON sri.sales_return_id = sr.id
       WHERE sr.damaged_written_off_at IS NULL
       GROUP BY sr.id, shp.shipment_code, so.order_code, c.name, proc_u.full_name
       HAVING COALESCE(SUM(sri.damaged_base_qty), 0) > 0
       ORDER BY sr.created_at ASC, sr.return_code ASC`,
    ),
  ]);
  return { pendingDamageRecords, pendingReturnWriteOffs };
}

export type ReadyDraftOrder = {
  id: string;
  order_code: string;
  channel: string;
  external_order_ref: string | null;
  customer: string;
  total_amount: string;
  created_at: Date;
};

export async function listReadyDraftOrders(): Promise<ReadyDraftOrder[]> {
  const { rows } = await db().query<ReadyDraftOrder>(
    `SELECT o.id, o.order_code, o.channel, o.external_order_ref, c.name AS customer, o.total_amount, o.created_at
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     WHERE o.status = 'DRAFT'
       AND EXISTS (SELECT 1 FROM sales_order_items soi WHERE soi.sales_order_id = o.id)
       AND NOT EXISTS (
         SELECT 1
         FROM sales_order_items soi
         JOIN product_units pu ON pu.id = soi.product_unit_id
         JOIN inventory_balances b ON b.product_id = pu.product_id
         WHERE soi.sales_order_id = o.id
         GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
         HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
       )
     ORDER BY o.created_at DESC, o.order_code DESC
     LIMIT 30`,
  );
  return rows;
}

export type RoleNotificationItem = {
  id: string;
  kind:
    | 'PO_PENDING'
    | 'PO_APPROVED'
    | 'PO_RETURNED'
    | 'DAMAGE_PENDING'
    | 'RETURN_DAMAGED_PENDING'
    | 'ORDER_BLOCKED'
    | 'ORDER_TO_FULFILL'
    | 'DRAFT_READY';
  title: string;
  detail: string;
  href: string;
  tone: 'danger' | 'warn' | 'ok';
};

export type RoleNotificationSummary = {
  total: number;
  byRoute: {
    '/don-mua': number;
    '/don-ban': number;
    '/hang-hong': number;
  };
  items: RoleNotificationItem[];
};

function prioritizeNotifications(items: RoleNotificationItem[], limit = 20): RoleNotificationItem[] {
  const rank: Record<RoleNotificationItem['tone'], number> = { danger: 0, ok: 1, warn: 2 };
  return [...items].sort((a, b) => rank[a.tone] - rank[b.tone]).slice(0, limit);
}

export async function getRoleNotifications(role: Role): Promise<RoleNotificationSummary> {
  if (role === 'MANAGER') {
    const [{ rows: poRows }, { rows: dmgRows }, { rows: retRows }] = await Promise.all([
      db().query<{ id: string; po_code: string; supplier_name: string; reason: string | null }>(
        `SELECT po.id, po.po_code, s.name AS supplier_name, po.reason
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         WHERE po.status = 'PENDING_APPROVAL' AND po.approved_by IS NULL AND po.sent_at IS NULL
         ORDER BY po.created_at ASC, po.po_code ASC`,
      ),
      db().query<{ id: string; damage_code: string; sku: string; base_unit: string; qty_base: number; reason: string }>(
        `SELECT dmg.id, dmg.damage_code, p.sku, p.base_unit, dmg.qty_base, dmg.reason
         FROM damage_records dmg
         JOIN products p ON p.id = dmg.product_id
         WHERE dmg.status = 'QUARANTINED'
         ORDER BY dmg.created_at ASC, dmg.damage_code ASC`,
      ),
      db().query<{ id: string; return_code: string; order_code: string; total_damaged: number }>(
        `SELECT sr.id, sr.return_code, so.order_code, COALESCE(SUM(sri.damaged_base_qty), 0)::integer AS total_damaged
         FROM sales_returns sr
         JOIN shipments shp ON shp.id = sr.shipment_id
         JOIN sales_orders so ON so.id = shp.sales_order_id
         JOIN sales_return_items sri ON sri.sales_return_id = sr.id
         WHERE sr.damaged_written_off_at IS NULL
         GROUP BY sr.id, so.order_code
         HAVING COALESCE(SUM(sri.damaged_base_qty), 0) > 0
         ORDER BY sr.created_at ASC, sr.return_code ASC`,
      ),
    ]);

    const items: RoleNotificationItem[] = [
      ...poRows.map(po => ({
        id: `po-pending-${po.id}`,
        kind: 'PO_PENDING' as const,
        title: `PO chờ duyệt: ${po.po_code}`,
        detail: `${po.supplier_name}${po.reason ? ` · ${po.reason}` : ''}`,
        href: poUrl(po.po_code),
        tone: 'danger' as const,
      })),
      ...dmgRows.map(dmg => ({
        id: `dmg-pending-${dmg.id}`,
        kind: 'DAMAGE_PENDING' as const,
        title: `Duyệt hủy hàng hỏng: ${dmg.damage_code}`,
        detail: `${dmg.sku} · ${qty(dmg.qty_base)} ${unitLabel(dmg.base_unit)} · ${dmg.reason}`,
        href: damageUrl(dmg.damage_code),
        tone: 'danger' as const,
      })),
      ...retRows.map(ret => ({
        id: `ret-pending-${ret.id}`,
        kind: 'RETURN_DAMAGED_PENDING' as const,
        title: `Tất toán hoàn hỏng: ${ret.return_code}`,
        detail: `Đơn ${ret.order_code} · ${qty(ret.total_damaged)} đv cơ sở`,
        href: returnUrl(ret.return_code),
        tone: 'danger' as const,
      })),
    ];

    const byRoute = {
      '/don-mua': poRows.length,
      '/don-ban': 0,
      '/hang-hong': dmgRows.length + retRows.length,
    };
    return {
      total: byRoute['/don-mua'] + byRoute['/don-ban'] + byRoute['/hang-hong'],
      byRoute,
      items: prioritizeNotifications(items),
    };
  }

  if (role === 'WAREHOUSE') {
    const [{ rows: returnedPos }, { rows: approvedPos }, { rows: orderRows }] = await Promise.all([
      db().query<{ id: string; po_code: string; review_note: string }>(
        `SELECT po.id, po.po_code, po.review_note
         FROM purchase_orders po
         WHERE po.status = 'DRAFT' AND po.review_note IS NOT NULL
         ORDER BY po.created_at DESC, po.po_code DESC`,
      ),
      db().query<{ id: string; po_code: string; supplier_name: string }>(
        `SELECT po.id, po.po_code, s.name AS supplier_name
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         WHERE po.status = 'PENDING_APPROVAL' AND po.approved_by IS NOT NULL AND po.sent_at IS NULL
         ORDER BY po.approved_at ASC NULLS LAST, po.created_at ASC, po.po_code ASC`,
      ),
      db().query<{ id: string; order_code: string; status: string; customer: string; has_reservation_shortage: boolean }>(
        `SELECT o.id, o.order_code, o.status, c.name AS customer,
           EXISTS (
             SELECT 1
             FROM sales_order_items soi
             WHERE soi.sales_order_id = o.id
               AND COALESCE((
                 SELECT SUM(sm.qty_delta)::integer
                 FROM stock_movements sm
                 WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
               ), 0) < soi.base_qty
           ) AS has_reservation_shortage
         FROM sales_orders o
         JOIN customers c ON c.id = o.customer_id
         WHERE o.status IN ('CONFIRMED', 'PACKING')
         ORDER BY o.confirmed_at ASC NULLS LAST, o.created_at ASC, o.order_code ASC`,
      ),
    ]);

    const items: RoleNotificationItem[] = [
      ...returnedPos.map(po => ({
        id: `po-returned-${po.id}`,
        kind: 'PO_RETURNED' as const,
        title: `PO bị trả sửa: ${po.po_code}`,
        detail: po.review_note,
        href: poUrl(po.po_code),
        tone: 'danger' as const,
      })),
      ...approvedPos.map(po => ({
        id: `po-approved-${po.id}`,
        kind: 'PO_APPROVED' as const,
        title: `PO đã duyệt, chờ gửi NCC: ${po.po_code}`,
        detail: `${po.supplier_name} · Xác nhận gửi NCC`,
        href: poUrl(po.po_code),
        tone: 'ok' as const,
      })),
      ...orderRows.map(o =>
        o.has_reservation_shortage
          ? {
              id: `wh-order-blocked-${o.id}`,
              kind: 'ORDER_BLOCKED' as const,
              title: `Đơn thiếu giữ (chặn xuất): ${o.order_code}`,
              detail: `${o.customer} · Cần giữ bù trước bàn giao`,
              href: orderUrl(o.order_code),
              tone: 'danger' as const,
            }
          : {
              id: `wh-order-fulfill-${o.id}`,
              kind: 'ORDER_TO_FULFILL' as const,
              title: `${o.status === 'CONFIRMED' ? 'Đơn chờ soạn' : 'Đơn đang soạn'}: ${o.order_code}`,
              detail: o.customer,
              href: orderUrl(o.order_code),
              tone: 'warn' as const,
            },
      ),
    ];

    const byRoute = {
      '/don-mua': returnedPos.length + approvedPos.length,
      '/don-ban': orderRows.length,
      '/hang-hong': 0,
    };
    return {
      total: byRoute['/don-mua'] + byRoute['/don-ban'] + byRoute['/hang-hong'],
      byRoute,
      items: prioritizeNotifications(items),
    };
  }

  // role === 'SALES'
  const [{ rows: blockedOrders }, { rows: [readyDraftTotalRow] }, readyDrafts] = await Promise.all([
    db().query<{ id: string; order_code: string; customer: string }>(
      `SELECT o.id, o.order_code, c.name AS customer
       FROM sales_orders o
       JOIN customers c ON c.id = o.customer_id
       WHERE o.status IN ('CONFIRMED', 'PACKING')
         AND EXISTS (
           SELECT 1
           FROM sales_order_items soi
           WHERE soi.sales_order_id = o.id
             AND COALESCE((
               SELECT SUM(sm.qty_delta)::integer
               FROM stock_movements sm
               WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
             ), 0) < soi.base_qty
         )
       ORDER BY o.confirmed_at ASC NULLS LAST, o.order_code ASC`,
    ),
    db().query<{ cnt: number }>(
      `SELECT COUNT(*)::integer AS cnt
       FROM sales_orders o
       WHERE o.status = 'DRAFT'
         AND EXISTS (SELECT 1 FROM sales_order_items soi WHERE soi.sales_order_id = o.id)
         AND NOT EXISTS (
           SELECT 1
           FROM sales_order_items soi
           JOIN product_units pu ON pu.id = soi.product_unit_id
           JOIN inventory_balances b ON b.product_id = pu.product_id
           WHERE soi.sales_order_id = o.id
           GROUP BY pu.product_id, b.on_hand_qty, b.quarantine_qty, b.reserved_qty
           HAVING SUM(soi.base_qty) > (b.on_hand_qty - b.quarantine_qty - b.reserved_qty)
         )`,
    ),
    listReadyDraftOrders(),
  ]);

  const items: RoleNotificationItem[] = [
    ...blockedOrders.map(o => ({
      id: `sales-order-blocked-${o.id}`,
      kind: 'ORDER_BLOCKED' as const,
      title: `Đơn bị thiếu giữ do hàng hỏng: ${o.order_code}`,
      detail: `${o.customer} · Đang bị chặn bàn giao`,
      href: orderUrl(o.order_code),
      tone: 'danger' as const,
    })),
    ...readyDrafts.map(o => ({
      id: `sales-draft-ready-${o.id}`,
      kind: 'DRAFT_READY' as const,
      title: `Đơn nháp đủ tồn: ${o.order_code}`,
      detail: `${o.customer} · Sẵn sàng xác nhận`,
      href: orderUrl(o.order_code),
      tone: 'ok' as const,
    })),
  ];

  const byRoute = {
    '/don-mua': 0,
    '/don-ban': blockedOrders.length + readyDraftTotalRow.cnt,
    '/hang-hong': 0,
  };
  return {
    total: byRoute['/don-mua'] + byRoute['/don-ban'] + byRoute['/hang-hong'],
    byRoute,
    items: prioritizeNotifications(items),
  };
}
