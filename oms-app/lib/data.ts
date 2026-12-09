import 'server-only';
import { Pool } from 'pg';
import type { Role } from './roles';
import type { bucketLabels } from './format';

const globalDb = globalThis as typeof globalThis & { omsPool?: Pool };
function db() {
  if (globalDb.omsPool) return globalDb.omsPool;
  const connectionString = process.env.DATABASE_URL;
  const ca = process.env.DATABASE_CA_CERT;
  if (!connectionString) throw new Error('Thiếu DATABASE_URL.');
  if (process.env.VERCEL && !ca) throw new Error('Thiếu DATABASE_CA_CERT của PostgreSQL preview.');
  // pg replaces the explicit CA if the URL carries its own TLS settings.
  if (ca && connectionString.includes('?')) throw new Error('Không thêm query string vào DATABASE_URL khi dùng DATABASE_CA_CERT.');
  return globalDb.omsPool ??= new Pool({ connectionString, max: 6, connectionTimeoutMillis: 4000,
    ...(ca ? { ssl: { ca, rejectUnauthorized: true } } : {}),
  });
}

export type Product = {
  id: string; sku: string; name: string; base_unit: string; reorder_point: number;
  on_hand: number; reserved: number; quarantine: number; returned_damaged: number;
  available: number; incoming: number; unit_name: string | null; price: string | null;
  mismatch: boolean; latest_receipt: string | null;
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
  const { rows } = await db().query<Product>(`${inventory}
    WHERE p.is_active AND ($1 = '' OR strpos(lower(p.sku || ' ' || p.name), lower($1)) > 0) ORDER BY p.sku`, [search]);
  return rows;
}

type Movement = {
  id: string; movement_type: string; qty_delta: number; balance_bucket: keyof typeof bucketLabels;
  receipt_code: string | null; actor: string; created_at: Date;
};
type Unit = { unit_name: string; base_qty_per_unit: number; catalogue_price: string };
export async function getProduct(sku: string) {
  const client = await db().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [product] } = await client.query<Product>(`${inventory} WHERE lower(p.sku) = lower($1)`, [sku]);
    if (!product) { await client.query('COMMIT'); return null; }
    const { rows: units } = await client.query<Unit>(`SELECT unit_name, base_qty_per_unit, catalogue_price FROM product_units WHERE product_id = $1 ORDER BY base_qty_per_unit, unit_name`, [product.id]);
    const { rows: movements } = await client.query<Movement>(`SELECT m.id, m.movement_type, m.qty_delta, m.balance_bucket, gr.receipt_code,
      u.full_name AS actor, m.created_at FROM stock_movements m JOIN users u ON u.id = m.created_by
      LEFT JOIN goods_receipts gr ON m.ref_type = 'GOODS_RECEIPT' AND gr.id = m.ref_id
      WHERE m.product_id = $1 ORDER BY m.created_at DESC, m.id`, [product.id]);
    await client.query('COMMIT');
    return { ...product, units, movements };
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

export type Receipt = { receipt_code: string; po_code: string; received_at: Date; supplier: string; item_count: number };
export async function listReceipts(limit: number) {
  const { rows } = await db().query<Receipt>(`SELECT gr.receipt_code, po.po_code, gr.received_at, s.name AS supplier, count(item.id)::integer AS item_count
    FROM goods_receipts gr JOIN purchase_orders po ON po.id = gr.purchase_order_id JOIN suppliers s ON s.id = po.supplier_id
    LEFT JOIN goods_receipt_items item ON item.goods_receipt_id = gr.id
    GROUP BY gr.id, po.po_code, s.name ORDER BY gr.received_at DESC, gr.receipt_code DESC LIMIT $1`, [limit]);
  return rows;
}

type ReceiptLine = { id: string; sku: string; name: string; base_unit: string; unit_name: string; input_qty: number; received_base_qty: number };
export async function getReceipt(code: string) {
  const { rows: [header] } = await db().query<Receipt & { id: string; actor: string; note: string | null; po_status: string }>(`SELECT gr.id, gr.receipt_code, gr.received_at, gr.note,
    po.po_code, po.status AS po_status, s.name AS supplier, u.full_name AS actor
    FROM goods_receipts gr JOIN purchase_orders po ON po.id = gr.purchase_order_id
    JOIN suppliers s ON s.id = po.supplier_id JOIN users u ON u.id = gr.received_by WHERE lower(gr.receipt_code) = lower($1)`, [code]);
  if (!header) return null;
  const { rows: lines } = await db().query<ReceiptLine>(`SELECT item.id, p.sku, p.name, p.base_unit, pu.unit_name, item.input_qty, item.received_base_qty
    FROM goods_receipt_items item JOIN product_units pu ON pu.id = item.received_unit_id
    JOIN products p ON p.id = pu.product_id WHERE item.goods_receipt_id = $1 ORDER BY p.sku, item.id`, [header.id]);
  return { ...header, lines };
}

type PurchaseLine = { id: string; sku: string; name: string; base_unit: string; ordered: number; received: number };
export async function getPurchaseOrder(code: string) {
  const { rows: [header] } = await db().query<{ id: string; po_code: string; status: string; supplier: string; sent_at: Date | null; closed_at: Date | null }>(`SELECT po.id, po.po_code, po.status, po.sent_at, po.closed_at, s.name AS supplier
    FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE lower(po.po_code) = lower($1)`, [code]);
  if (!header) return null;
  const [{ rows: lines }, { rows: receipts }] = await Promise.all([
    db().query<PurchaseLine>(`SELECT line.id, p.sku, p.name, p.base_unit, line.ordered_base_qty AS ordered,
      COALESCE((SELECT SUM(ri.received_base_qty) FROM goods_receipt_items ri WHERE ri.po_item_id = line.id), 0)::integer AS received
      FROM purchase_order_items line JOIN product_units pu ON line.product_unit_id = pu.id
      JOIN products p ON p.id = pu.product_id WHERE line.purchase_order_id = $1 ORDER BY p.sku, line.id`, [header.id]),
    db().query<Pick<Receipt, 'receipt_code' | 'received_at'>>(`SELECT receipt_code, received_at FROM goods_receipts WHERE purchase_order_id = $1 ORDER BY received_at`, [header.id]),
  ]);
  return { ...header, lines, receipts };
}

export async function listOrders(role: Role) {
  const { rows } = await db().query<{ order_code: string; status: string; customer: string; channel: string; created_at: Date }>(`SELECT o.order_code, o.status, c.name AS customer, o.channel, o.created_at
    FROM sales_orders o JOIN customers c ON c.id = o.customer_id
    WHERE NOT $1::boolean OR o.status IN ('CONFIRMED','PACKING') ORDER BY o.created_at DESC LIMIT 50`, [role === 'WAREHOUSE']);
  return rows;
}
