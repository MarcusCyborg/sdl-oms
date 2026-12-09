import { withTransaction } from '../scripts/connect.mjs';
import { connectTestDb } from '../scripts/test-db-target.mjs';
import { receiveOpeningStock } from './receive-opening-stock.mjs';

const version = 'm4-test-001';

const fixtures = [
  {
    sku: 'M4-NUOC',
    name: 'Nước đóng chai M4',
    baseUnit: 'BOTTLE',
    reorderPoint: 7,
    units: [
      { unitName: 'Chai', factor: 1, price: 10000 },
      { unitName: 'Thùng 10', factor: 10, price: 95000 },
    ],
    poCode: 'PO-OPEN-M4-S',
    receiptCode: 'GR-OPEN-M4-S',
    openingQty: 10,
  },
  {
    sku: 'M4-MULTI-A',
    name: 'Hàng ghép A',
    baseUnit: 'UNIT',
    reorderPoint: 2,
    units: [{ unitName: 'Cái', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M4-MA',
    receiptCode: 'GR-OPEN-M4-MA',
    openingQty: 5,
  },
  {
    sku: 'M4-MULTI-B',
    name: 'Hàng ghép B',
    baseUnit: 'UNIT',
    reorderPoint: 2,
    units: [{ unitName: 'Cái', factor: 1, price: 15000 }],
    poCode: 'PO-OPEN-M4-MB',
    receiptCode: 'GR-OPEN-M4-MB',
    openingQty: 1,
  },
  {
    sku: 'M4-THRESH',
    name: 'Hàng kiểm ngưỡng biên',
    baseUnit: 'BOTTLE',
    reorderPoint: 7,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M4-TH',
    receiptCode: 'GR-OPEN-M4-TH',
    openingQty: 10,
  },
  {
    sku: 'X-RACE',
    name: 'SKU tranh giữ X1',
    baseUnit: 'BOTTLE',
    reorderPoint: 3,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M4-XR',
    receiptCode: 'GR-OPEN-M4-XR',
    openingQty: 10,
  },
  {
    sku: 'X-LAP',
    name: 'SKU gửi lặp X2',
    baseUnit: 'BOTTLE',
    reorderPoint: 3,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M4-XL',
    receiptCode: 'GR-OPEN-M4-XL',
    openingQty: 9,
  },
];

const client = await connectTestDb();
try {
  await withTransaction(client, async () => {
    await client.query('SELECT pg_advisory_xact_lock(55332, 4)');
    await client.query('CREATE TABLE IF NOT EXISTS demo_seed_versions (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const existing = await client.query('SELECT 1 FROM demo_seed_versions WHERE version = $1', [version]);
    if (existing.rowCount) {
      console.log(`${version} đã áp dụng; không ghi thêm dữ liệu test.`);
      return;
    }

    const { rows: users } = await client.query('SELECT id, role FROM users');
    const actors = Object.fromEntries(users.map(u => [u.role, u.id]));
    if (!actors.MANAGER || !actors.SALES || !actors.WAREHOUSE) {
      throw new Error('Cần chạy npm run db:seed (V0) trước khi seed dữ liệu test M4.');
    }

    const { rows: [supplier] } = await client.query('SELECT id FROM suppliers ORDER BY name LIMIT 1');
    if (!supplier) throw new Error('Thiếu nhà cung cấp mẫu.');

    const { rows: customerRows } = await client.query("SELECT id FROM customers WHERE name = 'Đại lý M4 Demo'");
    if (customerRows.length === 0) {
      await client.query(
        `INSERT INTO customers (name, phone, default_ship_to, default_bill_to)
         VALUES ('Đại lý M4 Demo', '0901000404', '123 Đường Test M4, Q.1, TP.HCM', '456 Đường Hóa Đơn M4, Q.1, TP.HCM')`,
      );
    }

    for (const item of fixtures) {
      const { rows: [product] } = await client.query(
        `INSERT INTO products (sku, name, base_unit, reorder_point)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [item.sku, item.name, item.baseUnit, item.reorderPoint],
      );
      let baseUnitId = null;
      for (const u of item.units) {
        const { rows: [unit] } = await client.query(
          `INSERT INTO product_units (product_id, unit_name, base_qty_per_unit, catalogue_price)
           VALUES ($1, $2, $3, $4)
           RETURNING id, base_qty_per_unit`,
          [product.id, u.unitName, u.factor, u.price],
        );
        if (unit.base_qty_per_unit === 1) baseUnitId = unit.id;
      }
      await client.query('INSERT INTO inventory_balances (product_id) VALUES ($1)', [product.id]);

      const { rows: [po] } = await client.query(
        `INSERT INTO purchase_orders (po_code, supplier_id, created_by, approved_by, status, sent_at)
         VALUES ($1, $2, $3, $4, 'OPEN', now())
         RETURNING id`,
        [item.poCode, supplier.id, actors.WAREHOUSE, actors.MANAGER],
      );
      const { rows: [poItem] } = await client.query(
        `INSERT INTO purchase_order_items (purchase_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, ordered_base_qty)
         VALUES ($1, $2, 1, $3, $3)
         RETURNING id`,
        [po.id, baseUnitId, item.openingQty],
      );
      await receiveOpeningStock(client, {
        poId: po.id,
        poItemId: poItem.id,
        unitId: baseUnitId,
        receiverId: actors.WAREHOUSE,
        receiptCode: item.receiptCode,
        inputQty: item.openingQty,
      });
    }

    await client.query('INSERT INTO demo_seed_versions (version) VALUES ($1)', [version]);
    console.log(`Áp dụng ${version}: đã tạo 6 SKU test M4 và tồn đầu kỳ qua phiếu nhập.`);
  });
} finally {
  await client.end();
}
