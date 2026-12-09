import { withTransaction } from '../scripts/connect.mjs';
import { connectTestDb } from '../scripts/test-db-target.mjs';
import { receiveOpeningStock } from './receive-opening-stock.mjs';

const version = 'm6-test-001';

const fixtures = [
  {
    sku: 'R-A',
    name: 'Nước uống trả hàng R1-R2',
    baseUnit: 'BOTTLE',
    reorderPoint: 3,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-RA',
    receiptCode: 'GR-OPEN-M6-RA',
    openingQty: 8,
  },
  {
    sku: 'R-PART',
    name: 'Sản phẩm trả một phần R1',
    baseUnit: 'BOTTLE',
    reorderPoint: 2,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-RP',
    receiptCode: 'GR-OPEN-M6-RP',
    openingQty: 8,
  },
  {
    sku: 'R-MULTI',
    name: 'Sản phẩm hai phiếu trả cùng SKU',
    baseUnit: 'BOTTLE',
    reorderPoint: 2,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-RM',
    receiptCode: 'GR-OPEN-M6-RM',
    openingQty: 10,
  },
  {
    sku: 'R-RACE',
    name: 'Sản phẩm kiểm tranh chấp trả M6',
    baseUnit: 'BOTTLE',
    reorderPoint: 2,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-RR',
    receiptCode: 'GR-OPEN-M6-RR',
    openingQty: 10,
  },
  {
    sku: 'X-HONG',
    name: 'Sản phẩm kiểm hỏng trong kho X3',
    baseUnit: 'BOTTLE',
    reorderPoint: 5,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-XH',
    receiptCode: 'GR-OPEN-M6-XH',
    openingQty: 10,
  },
  {
    sku: 'X-ALLOC',
    name: 'Sản phẩm phân bổ giữ nhiều đơn X3',
    baseUnit: 'BOTTLE',
    reorderPoint: 3,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-XA',
    receiptCode: 'GR-OPEN-M6-XA',
    openingQty: 10,
  },
  {
    sku: 'X-M6-RACE',
    name: 'Sản phẩm tranh chấp cách ly M6',
    baseUnit: 'BOTTLE',
    reorderPoint: 3,
    units: [{ unitName: 'Chai', factor: 1, price: 10000 }],
    poCode: 'PO-OPEN-M6-XR',
    receiptCode: 'GR-OPEN-M6-XR',
    openingQty: 10,
  },
];

const client = await connectTestDb();
try {
  await withTransaction(client, async () => {
    await client.query('SELECT pg_advisory_xact_lock(55332, 6)');
    await client.query('CREATE TABLE IF NOT EXISTS demo_seed_versions (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const existing = await client.query('SELECT 1 FROM demo_seed_versions WHERE version = $1', [version]);
    if (existing.rowCount) {
      console.log(`${version} đã áp dụng; không ghi thêm dữ liệu test M6.`);
      return;
    }

    const { rows: users } = await client.query('SELECT id, role FROM users');
    const actors = Object.fromEntries(users.map(u => [u.role, u.id]));
    if (!actors.MANAGER || !actors.SALES || !actors.WAREHOUSE) {
      throw new Error('Cần chạy npm run db:seed (V0) trước khi seed dữ liệu test M6.');
    }

    const { rows: [supplier] } = await client.query('SELECT id FROM suppliers ORDER BY name LIMIT 1');
    if (!supplier) throw new Error('Thiếu nhà cung cấp mẫu.');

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
    console.log(`Áp dụng ${version}: đã tạo 7 SKU test M6 (R-A, R-PART, R-MULTI, R-RACE, X-HONG, X-ALLOC, X-M6-RACE).`);
  });
} finally {
  await client.end();
}
