import { connect, withTransaction } from './connect.mjs';
import { receiveOpeningStock } from '../db/receive-opening-stock.mjs';

const version = 'v0-opening-001';
const client = await connect();
try {
  await withTransaction(client, async () => {
    await client.query('SELECT pg_advisory_xact_lock(55332, 1)');
    await client.query('CREATE TABLE IF NOT EXISTS demo_seed_versions (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const existing = await client.query('SELECT 1 FROM demo_seed_versions WHERE version = $1', [version]);
    if (existing.rowCount) {
      console.log(`${version} đã áp dụng; không ghi thêm chứng từ.`);
      return;
    }
    const { rows } = await client.query(`INSERT INTO users (full_name, email, role) VALUES
      ('Quản lý demo','manager@oms.example','MANAGER'),
      ('Nhân viên bán hàng demo','sales@oms.example','SALES'),
      ('Nhân viên kho demo','warehouse@oms.example','WAREHOUSE') RETURNING id, role`);
    const actors = Object.fromEntries(rows.map(x => [x.role, x.id]));
    await client.query(`INSERT INTO customers (name, default_ship_to, default_bill_to)
      VALUES ('Cửa hàng demo', 'Địa chỉ giao hàng mẫu', 'Địa chỉ hóa đơn mẫu')`);
    const { rows: [supplier] } = await client.query(`INSERT INTO suppliers (name, contact_info)
      VALUES ('Nhà cung cấp demo', 'supplier@oms.example') RETURNING id`);
    const { rows: [product] } = await client.query(`INSERT INTO products (sku, name, base_unit, reorder_point)
      VALUES ('S-NUOC','Nước uống đóng chai','BOTTLE',3) RETURNING id`);
    const { rows: [unit] } = await client.query(`INSERT INTO product_units (product_id, unit_name, base_qty_per_unit, catalogue_price)
      VALUES ($1,'Chai',1,6000) RETURNING id`, [product.id]);
    await client.query('INSERT INTO inventory_balances (product_id) VALUES ($1)', [product.id]);
    const { rows: [po] } = await client.query(`INSERT INTO purchase_orders (po_code, supplier_id, created_by, approved_by, status, sent_at)
      VALUES ('PO-OPEN-S',$1,$2,$3,'OPEN',now()) RETURNING id`, [supplier.id, actors.WAREHOUSE, actors.MANAGER]);
    const { rows: [poItem] } = await client.query(`INSERT INTO purchase_order_items (purchase_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, ordered_base_qty)
      VALUES ($1,$2,1,10,10) RETURNING id`, [po.id, unit.id]);
    await receiveOpeningStock(client, { poId: po.id, poItemId: poItem.id, unitId: unit.id,
      receiverId: actors.WAREHOUSE, receiptCode: 'GR-OPEN-S', inputQty: 10 });
    await client.query('INSERT INTO demo_seed_versions (version) VALUES ($1)', [version]);
    console.log(`Áp dụng ${version}: PO-OPEN-S → GR-OPEN-S → STOCK_IN / ON_HAND +10 chai.`);
  });
} finally {
  await client.end();
}
