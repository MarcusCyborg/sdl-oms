import 'server-only';
import type { PoolClient } from 'pg';
import { db } from './db';
import type { Role } from './roles';
import type { bucketLabels } from './format';

export type Product = {
  id: string;
  sku: string;
  name: string;
  base_unit: string;
  reorder_point: number;
  on_hand: number;
  reserved: number;
  quarantine: number;
  returned_damaged: number;
  available: number;
  incoming: number;
  unit_name: string | null;
  price: string | null;
  mismatch: boolean;
  latest_receipt: string | null;
};

const inventory = `SELECT p.id, p.sku, p.name, p.base_unit, p.reorder_point,
  b.on_hand_qty AS on_hand, b.reserved_qty AS reserved, b.quarantine_qty AS quarantine,
  b.returned_damaged_qty AS returned_damaged, b.on_hand_qty - b.quarantine_qty - b.reserved_qty AS available,
  incoming.qty AS incoming, base.unit_name, base.catalogue_price AS price, latest.receipt_code AS latest_receipt,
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

export async function findProducts(search: string) {
  const { rows } = await db().query<Product>(
    `${inventory}
    WHERE p.is_active AND ($1 = '' OR strpos(lower(p.sku || ' ' || p.name), lower($1)) > 0) ORDER BY p.sku`,
    [search],
  );
  return rows;
}

type Movement = {
  id: string;
  movement_type: string;
  qty_delta: number;
  balance_bucket: keyof typeof bucketLabels;
  ref_type: string;
  receipt_code: string | null;
  order_code: string | null;
  shipment_code: string | null;
  actor: string;
  created_at: Date;
};

type Unit = { unit_name: string; base_qty_per_unit: number; catalogue_price: string };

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

export async function getProduct(sku: string) {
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
    const { rows: movements } = await client.query<Movement>(
      `SELECT m.id, m.movement_type, m.qty_delta, m.balance_bucket, m.ref_type,
         gr.receipt_code, so.order_code, shp.shipment_code,
         u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN users u ON u.id = m.created_by
       LEFT JOIN goods_receipts gr ON m.ref_type = 'GOODS_RECEIPT' AND gr.id = m.ref_id
       LEFT JOIN sales_orders so ON m.ref_type = 'SALES_ORDER' AND so.id = m.ref_id
       LEFT JOIN shipments shp ON m.ref_type = 'SHIPMENT' AND shp.id = m.ref_id
       WHERE m.product_id = $1
       ORDER BY m.created_at DESC, m.id`,
      [product.id],
    );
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
    await client.query('COMMIT');
    return { ...product, units, movements, orderLinks, purchaseLinks };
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

type ReceiptLine = { id: string; product_id: string; sku: string; name: string; base_unit: string; unit_name: string; input_qty: number; received_base_qty: number };
export async function getReceipt(code: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [header] } = await client.query<Receipt & { id: string; actor: string; note: string | null; po_status: string; po_approved_by: string | null; po_sent_at: Date | null }>(
      `SELECT gr.id, gr.receipt_code, gr.received_at, gr.note,
         po.po_code, po.status AS po_status, po.approved_by AS po_approved_by, po.sent_at AS po_sent_at,
         s.name AS supplier, u.full_name AS actor
       FROM goods_receipts gr
       JOIN purchase_orders po ON po.id = gr.purchase_order_id
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN users u ON u.id = gr.received_by
       WHERE lower(gr.receipt_code) = lower($1)`,
      [code],
    );
    if (!header) {
      await client.query('COMMIT');
      return null;
    }
    const { rows: lines } = await client.query<ReceiptLine>(
      `SELECT item.id, p.id AS product_id, p.sku, p.name, p.base_unit, pu.unit_name, item.input_qty, item.received_base_qty
       FROM goods_receipt_items item
       JOIN product_units pu ON pu.id = item.received_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE item.goods_receipt_id = $1
       ORDER BY p.sku, item.id`,
      [header.id],
    );
    const productIds = [...new Set(lines.map(l => l.product_id))];
    const suggestedDrafts = await findRelatedDraftOrders(client, productIds);
    await client.query('COMMIT');
    return { ...header, lines, suggestedDrafts };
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
  has_shortage: boolean;
  created_at: Date;
};

export async function listOrders(role: Role) {
  const { rows } = await db().query<OrderSummary>(
    `SELECT o.id, o.order_code, o.status, c.name AS customer, o.channel, o.external_order_ref, o.total_amount,
       inv.invoice_code, inv.status AS invoice_status, shp.shipment_code,
       COALESCE(draft_check.has_shortage, false) AS has_shortage,
       o.created_at
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN invoices inv ON inv.sales_order_id = o.id
     LEFT JOIN shipments shp ON shp.sales_order_id = o.id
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
       inv.invoice_code, inv.status AS invoice_status, shp.shipment_code, false AS has_shortage, o.created_at
     FROM sales_orders o
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN invoices inv ON inv.sales_order_id = o.id
     LEFT JOIN shipments shp ON shp.sales_order_id = o.id
     WHERE o.status IN ('SHIPPED', 'COMPLETED')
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

    const { rows: movements } = await client.query<{
      id: string;
      sku: string;
      base_unit: string;
      movement_type: string;
      qty_delta: number;
      balance_bucket: keyof typeof bucketLabels;
      ref_type: string;
      ref_code: string;
      actor: string;
      created_at: Date;
    }>(
      `SELECT m.id, p.sku, p.base_unit, m.movement_type, m.qty_delta, m.balance_bucket, m.ref_type,
         CASE WHEN m.ref_type = 'SALES_ORDER' THEN $2 ELSE $3 END AS ref_code,
         u.full_name AS actor, m.created_at
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       JOIN users u ON u.id = m.created_by
       WHERE (m.ref_type = 'SALES_ORDER' AND m.ref_id = $1)
          OR ($4::uuid IS NOT NULL AND m.ref_type = 'SHIPMENT' AND m.ref_id = $4)
       ORDER BY m.created_at DESC, m.id`,
      [order.id, order.order_code, shipment?.shipment_code ?? '', shipment?.id ?? null],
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

    return {
      ...order,
      lines,
      skuShortages,
      invoice: invoice ?? null,
      shipment: shipment ?? null,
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
    channel: string;
    external_order_ref: string | null;
    customer_name: string;
    ship_to_address: string;
    bill_to_address: string;
    shipment_code: string | null;
  }>(
    `SELECT inv.id, inv.invoice_code, inv.status, inv.total_amount, inv.issued_at, inv.voided_at,
       so.id AS sales_order_id, so.order_code, so.status AS order_status, so.channel, so.external_order_ref,
       c.name AS customer_name, so.ship_to_address, so.bill_to_address, shp.shipment_code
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
      channel: string;
      external_order_ref: string | null;
      customer_name: string;
      ship_to_address: string;
      invoice_code: string | null;
    }>(
      `SELECT s.id, s.shipment_code, s.carrier_method, s.tracking_code, s.dispatched_at, u.full_name AS dispatched_by_name,
         so.id AS sales_order_id, so.order_code, so.status AS order_status, so.channel, so.external_order_ref,
         c.name AS customer_name, so.ship_to_address, inv.invoice_code
       FROM shipments s
       JOIN users u ON u.id = s.dispatched_by
       JOIN sales_orders so ON so.id = s.sales_order_id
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
      input_qty: number;
      shipped_base_qty: number;
      on_hand_now: number;
      quarantine_now: number;
      reorder_point: number;
    }>(
      `SELECT si.id, si.sales_order_item_id, p.sku, p.name AS product_name, p.base_unit,
         pu.unit_name, soi.input_qty, si.shipped_base_qty,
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

    await client.query('COMMIT');
    return { ...shipment, lines, movements };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
