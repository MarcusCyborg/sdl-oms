import { expect, test, type Page } from '@playwright/test';
import { connectTestDb, testWebUrl } from '../scripts/test-db-target.mjs';

test.beforeAll(async ({}, testInfo) => {
  expect(testInfo.project.name).toBe('m5-managed-edge');
  expect(testInfo.project.use.baseURL).toBe(testWebUrl());
  const client = await connectTestDb();
  await client.end();
});

async function getSkuDbState(sku: string) {
  const client = await connectTestDb();
  try {
    const { rows: [row] } = await client.query(
      `SELECT p.id, p.sku, p.reorder_point,
         b.on_hand_qty AS h, b.reserved_qty AS r, b.quarantine_qty AS q, b.returned_damaged_qty AS d,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty) AS available,
         COALESCE((
           SELECT SUM(GREATEST(item.ordered_base_qty - COALESCE(rec.qty, 0), 0))::int
           FROM purchase_order_items item
           JOIN product_units pu ON pu.id = item.product_unit_id
           JOIN purchase_orders po ON po.id = item.purchase_order_id
           LEFT JOIN LATERAL (SELECT SUM(received_base_qty) AS qty FROM goods_receipt_items WHERE po_item_id = item.id) rec ON true
           WHERE pu.product_id = p.id AND po.sent_at IS NOT NULL AND po.status IN ('OPEN', 'PARTIALLY_RECEIVED')
         ), 0)::int AS incoming
       FROM products p
       JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.sku = $1`,
      [sku],
    );
    const { rows: movements } = await client.query(
      `SELECT movement_type, balance_bucket, qty_delta, ref_type, sales_order_item_id
       FROM stock_movements WHERE product_id = $1 ORDER BY created_at ASC, id ASC`,
      [row.id],
    );
    return { balance: row, movements };
  } finally {
    await client.end();
  }
}

async function getOrderDbState(orderCode: string) {
  const client = await connectTestDb();
  try {
    const { rows: [order] } = await client.query(
      `SELECT o.id, o.order_code, o.channel, o.external_order_ref, o.status, o.total_amount,
         inv.invoice_code, inv.status AS invoice_status, inv.total_amount AS invoice_total, inv.voided_at,
         shp.shipment_code,
         (SELECT count(*)::int FROM stock_movements m WHERE m.ref_type = 'SALES_ORDER' AND m.ref_id = o.id) AS order_movements,
         (SELECT array_agg(m.qty_delta ORDER BY soi.id, m.created_at) FROM sales_order_items soi
          JOIN stock_movements m ON m.sales_order_item_id = soi.id AND m.balance_bucket = 'RESERVED' AND m.ref_id = o.id
          WHERE soi.sales_order_id = o.id) AS reserved_deltas_by_line
       FROM sales_orders o
       LEFT JOIN invoices inv ON inv.sales_order_id = o.id
       LEFT JOIN shipments shp ON shp.sales_order_id = o.id
       WHERE o.order_code = $1`,
      [orderCode],
    );
    return order;
  } finally {
    await client.end();
  }
}

async function getPoDbState(poCode: string) {
  const client = await connectTestDb();
  try {
    const { rows: [po] } = await client.query(
      `SELECT po.id, po.po_code, po.status, po.approved_by, po.sent_at, po.closed_at,
         (SELECT array_agg(gr.receipt_code ORDER BY gr.received_at, gr.receipt_code) FROM goods_receipts gr WHERE gr.purchase_order_id = po.id) AS receipts
       FROM purchase_orders po
       WHERE po.po_code = $1`,
      [poCode],
    );
    const { rows: lines } = await client.query(
      `SELECT p.sku, poi.ordered_base_qty AS ordered,
         COALESCE((SELECT SUM(gri.received_base_qty) FROM goods_receipt_items gri WHERE gri.po_item_id = poi.id), 0)::int AS received
       FROM purchase_order_items poi
       JOIN product_units pu ON pu.id = poi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE poi.purchase_order_id = $1
       ORDER BY p.sku`,
      [po.id],
    );
    const { rows: receiptLines } = await client.query(
      `SELECT gr.receipt_code, p.sku, item.received_base_qty,
         poi.purchase_order_id = gr.purchase_order_id AS correct_po_line,
         received_unit.product_id = ordered_unit.product_id AS correct_sku
       FROM goods_receipts gr
       JOIN goods_receipt_items item ON item.goods_receipt_id = gr.id
       JOIN purchase_order_items poi ON poi.id = item.po_item_id
       JOIN product_units ordered_unit ON ordered_unit.id = poi.product_unit_id
       JOIN product_units received_unit ON received_unit.id = item.received_unit_id
       JOIN products p ON p.id = ordered_unit.product_id
       WHERE gr.purchase_order_id = $1
       ORDER BY gr.received_at, gr.receipt_code, p.sku`,
      [po.id],
    );
    return { ...po, lines, receiptLines };
  } finally {
    await client.end();
  }
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('M5 demo chính: S1 -> S2 -> S3 -> S4 -> S5 liền mạch trên cùng DB + màn hình hẹp', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  let wholesaleOrderCode = '';
  let ecomOrderCode = '';
  let replenishPoCode = '';
  let replenishReceiptCode = '';
  let ecomInvoiceCode = '';

  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  await test.step('S1-S2: Sales tạo đơn sỉ 4 (Confirmed) và đơn sàn S-SAN 7 (Draft thiếu 1)', async () => {
    await roleSelect.selectOption('SALES');
    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    await page.getByLabel('Kênh bán').selectOption('WHOLESALE');
    const unit1 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    await unit1.selectOption((await unit1.locator('option', { hasText: 'S-NUOC · Nước uống đóng chai — Chai' }).getAttribute('value'))!);
    await page.getByLabel('Số lượng (dòng 1)').fill('4');
    await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
    wholesaleOrderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Đơn bán', exact: true }).click();
    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    await page.getByLabel('Kênh bán').selectOption('ECOMMERCE');
    await page.getByLabel('Mã đơn sàn tham chiếu').fill('S-SAN');
    const unit2 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    await unit2.selectOption((await unit2.locator('option', { hasText: 'S-NUOC · Nước uống đóng chai — Chai' }).getAttribute('value'))!);
    await page.getByLabel('Số lượng (dòng 1)').fill('7');
    await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?shortage=1$/);
    ecomOrderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
    await expect(page.getByText(/thiếu 1 chai/i).first()).toBeVisible();
  });

  await test.step('S3: Kho xuất đơn sỉ 4 -> H=6, R=0, V=6 và cảnh báo dưới ngưỡng 7', async () => {
    await roleSelect.selectOption('WAREHOUSE');
    await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Hàng chờ soạn', exact: true }).click();
    await page.getByRole('link', { name: wholesaleOrderCode, exact: true }).click();
    await page.getByRole('button', { name: 'Chuyển sang Đang soạn (Packing)' }).click();
    await page.getByRole('button', { name: 'Bàn giao vận chuyển' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${wholesaleOrderCode}\\?notice=dispatched$`));
    await page.getByRole('button', { name: 'Đánh dấu giao thành công' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${wholesaleOrderCode}\\?notice=completed$`));

    const skuAfterS3 = await getSkuDbState('S-NUOC');
    expect(skuAfterS3.balance).toMatchObject({ h: 6, r: 0, q: 0, d: 0, available: 6, incoming: 0 });
  });

  await test.step('S4: Kho lập PO mua bù 5 chai -> Quản lý duyệt -> Kho gửi NCC -> Kho nhận đủ 5', async () => {
    await page.goto('/');
    const alertRow = page.locator('tbody tr').filter({ hasText: 'Cần đặt thêm' }).filter({ hasText: 'S-NUOC' });
    await expect(alertRow).toBeVisible();
    await alertRow.getByRole('link', { name: 'Đề nghị mua bù' }).click();
    await expect(page).toHaveURL(/\/don-mua\/tao\?sku=S-NUOC&reason=reorder$/);

    await page.getByLabel('Số lượng đặt (dòng 1)').fill('5');
    await noOverflow(page);
    await page.getByRole('button', { name: 'Lưu và trình duyệt' }).click();
    await expect(page).toHaveURL(/\/don-mua\/PO-\d+\?notice=submitted$/);
    replenishPoCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    let poDb = await getPoDbState(replenishPoCode);
    expect(poDb.status).toBe('PENDING_APPROVAL');
    expect(poDb.approved_by).toBeNull();
    expect(poDb.sent_at).toBeNull();
    expect((await getSkuDbState('S-NUOC')).balance).toMatchObject({ h: 6, r: 0, available: 6, incoming: 0 });

    // Quản lý duyệt (nhưng chưa gửi NCC -> Đang về vẫn 0)
    await roleSelect.selectOption('MANAGER');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hàng đợi duyệt đề nghị mua (PO)' })).toBeVisible();
    await page.locator('tbody tr').filter({ hasText: replenishPoCode }).getByRole('link', { name: 'Xem & duyệt' }).click();
    await page.getByRole('button', { name: 'Duyệt PO' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${replenishPoCode}\\?notice=approved$`));
    await expect(page.getByText('Đã duyệt, chờ gửi', { exact: true }).first()).toBeVisible();

    poDb = await getPoDbState(replenishPoCode);
    expect(poDb.status).toBe('PENDING_APPROVAL');
    expect(poDb.approved_by).toBeTruthy();
    expect(poDb.sent_at).toBeNull();
    expect((await getSkuDbState('S-NUOC')).balance).toMatchObject({ h: 6, r: 0, available: 6, incoming: 0 });

    // Kho xác nhận gửi NCC -> OPEN, Đang về = 5, H vẫn = 6
    await roleSelect.selectOption('WAREHOUSE');
    await page.reload();
    await page.getByRole('button', { name: 'Xác nhận đã gửi NCC' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${replenishPoCode}\\?notice=sent$`));
    await expect(page.getByText('Đang mở', { exact: true }).first()).toBeVisible();
    await expect(page.locator('td[data-label="Đang về"]')).toHaveText('5 chai');

    poDb = await getPoDbState(replenishPoCode);
    expect(poDb.status).toBe('OPEN');
    expect(poDb.sent_at).toBeTruthy();
    expect((await getSkuDbState('S-NUOC')).balance).toMatchObject({ h: 6, r: 0, available: 6, incoming: 5 });

    // Kho nhận đủ 5 chai -> PO đóng, H=11, R=0, Đang về=0, đơn sàn vẫn Draft
    await page.getByLabel('Số thực nhận (S-NUOC)').fill('5');
    await page.getByRole('button', { name: 'Ghi nhận phiếu nhập' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${replenishPoCode}\\?notice=received&receipt=GR-\\d+$`));
    await expect(page.getByText('Đã đóng', { exact: true }).first()).toBeVisible();
    await expect(page.locator('td[data-label="Đã nhận"]')).toHaveText('5 chai');
    await expect(page.locator('td[data-label="Chưa giao"]')).toHaveText('0 chai');
    await expect(page.locator('td[data-label="Đang về"]')).toHaveText('0 chai');
    await expect(page.getByText('Đủ tồn — sẵn sàng xác nhận')).toBeVisible();

    poDb = await getPoDbState(replenishPoCode);
    expect(poDb.status).toBe('CLOSED');
    expect(poDb.receipts).toHaveLength(1);
    replenishReceiptCode = poDb.receipts[0];

    expect((await getSkuDbState('S-NUOC')).balance).toMatchObject({ h: 11, r: 0, q: 0, d: 0, available: 11, incoming: 0 });
    const draftAfterS4 = await getOrderDbState(ecomOrderCode);
    expect(draftAfterS4.status).toBe('DRAFT');
    expect(draftAfterS4.invoice_code).toBeNull();

    // Lần chứng từ: từ SKU -> phiếu nhận -> về đúng PO
    await page.goto('/sku/S-NUOC');
    await expect(page.getByText('Cảnh báo dưới ngưỡng nhập')).toHaveCount(0);
    await page.getByRole('link', { name: replenishReceiptCode, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/phieu-nhap/${replenishReceiptCode}$`));
    await expect(page.getByText('Đủ tồn — sẵn sàng xác nhận')).toBeVisible();
    await page.getByRole('link', { name: replenishPoCode, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${replenishPoCode}$`));
  });

  await test.step('S5: Sales mở lại chính đơn sàn S-SAN đang thiếu và xác nhận -> H=11, R=7, V=4, Invoice 70.000 đ', async () => {
    await roleSelect.selectOption('SALES');
    await page.getByRole('link', { name: ecomOrderCode, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${ecomOrderCode}$`));
    await expect(page.getByText('Đơn nháp đang thiếu tồn khả dụng')).toHaveCount(0);

    await page.getByRole('button', { name: 'Xác nhận đơn' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${ecomOrderCode}\\?notice=confirmed$`));
    await expect(page.getByText('Đã xác nhận', { exact: true }).first()).toBeVisible();

    const confirmedEcom = await getOrderDbState(ecomOrderCode);
    expect(confirmedEcom.status).toBe('CONFIRMED');
    expect(confirmedEcom.invoice_status).toBe('ISSUED');
    expect(Number(confirmedEcom.invoice_total)).toBe(70000);
    expect(confirmedEcom.reserved_deltas_by_line).toEqual([7]);
    ecomInvoiceCode = confirmedEcom.invoice_code;

    await page.getByRole('link', { name: ecomInvoiceCode, exact: true }).click();
    await expect(page.getByText(/70\.000\s*₫/).first()).toBeVisible();

    await page.goto('/sku/S-NUOC');
    await expect(page.getByText('Cảnh báo dưới ngưỡng nhập')).toHaveCount(0);
    const skuFinal = await getSkuDbState('S-NUOC');
    expect(skuFinal.balance).toMatchObject({ h: 11, r: 7, q: 0, d: 0, available: 4, incoming: 0 });
    const onHandSum = skuFinal.movements.filter(m => m.balance_bucket === 'ON_HAND').reduce((s, m) => s + m.qty_delta, 0);
    const reservedSum = skuFinal.movements.filter(m => m.balance_bucket === 'RESERVED').reduce((s, m) => s + m.qty_delta, 0);
    expect(onHandSum).toBe(11);
    expect(reservedSum).toBe(7);
  });

  await test.step('Kiểm tra tràn ngang màn hình hẹp 390x844', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [
      '/',
      '/don-mua',
      '/don-mua/tao',
      `/don-mua/${replenishPoCode}`,
      `/phieu-nhap/${replenishReceiptCode}`,
      `/don-ban/${ecomOrderCode}`,
      `/hoa-don/${ecomInvoiceCode}`,
      '/sku/S-NUOC',
    ]) {
      await page.goto(url);
      await noOverflow(page);
    }
  });

  console.log(JSON.stringify({
    test: 'S1-S5',
    wholesaleOrderCode,
    ecomOrderCode,
    replenishPoCode,
    replenishReceiptCode,
    ecomInvoiceCode,
  }));
  expect(errors).toEqual([]);
});

test('M5 C1: Hủy đơn Packing (H=6, R=3 -> R=0, invoice Void) và hủy riêng Draft 1 chai', async ({ page }) => {
  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  // Đơn 3 chai xác nhận -> Packing -> Sales hủy
  await roleSelect.selectOption('SALES');
  await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
  const unit1 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await unit1.selectOption((await unit1.locator('option', { hasText: /^C-A · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng (dòng 1)').fill('3');
  await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
  await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
  const cOrderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  const afterConfirm = await getOrderDbState(cOrderCode);
  const cInvoiceCode = afterConfirm.invoice_code;
  expect(afterConfirm.invoice_status).toBe('ISSUED');
  expect((await getSkuDbState('C-A')).balance).toMatchObject({ h: 6, r: 3, available: 3 });

  await roleSelect.selectOption('WAREHOUSE');
  await page.reload();
  await page.getByRole('button', { name: 'Chuyển sang Đang soạn (Packing)' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${cOrderCode}\\?notice=packing$`));

  await roleSelect.selectOption('SALES');
  await page.reload();
  const switchTab = await page.context().newPage();
  try {
    await switchTab.goto('/');
    await switchTab.getByLabel('Vai trò demo').selectOption('WAREHOUSE');
    await expect(switchTab.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
    const [orderBefore, skuBefore] = await Promise.all([getOrderDbState(cOrderCode), getSkuDbState('C-A')]);
    await page.getByRole('button', { name: 'Hủy đơn hàng' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Không thể hủy đơn' }))
      .toContainText('Chỉ vai trò Sales Staff mới được hủy đơn bán.');
    expect(await getOrderDbState(cOrderCode)).toEqual(orderBefore);
    expect(await getSkuDbState('C-A')).toEqual(skuBefore);
    await switchTab.getByLabel('Vai trò demo').selectOption('SALES');
    await expect(switchTab.getByRole('link', { name: 'Tạo đơn bán' })).toBeVisible();
  } finally {
    await switchTab.close();
  }
  await page.reload();
  await page.getByRole('button', { name: 'Hủy đơn hàng' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${cOrderCode}\\?notice=cancelled$`));
  await expect(page.getByText('Đã hủy (Void)').first()).toBeVisible();
  await expect(page.getByText('+3 chai').first()).toBeVisible();
  await expect(page.getByText('-3 chai').first()).toBeVisible();

  const afterCancel = await getOrderDbState(cOrderCode);
  expect(afterCancel).toMatchObject({
    status: 'CANCELLED',
    invoice_code: cInvoiceCode,
    invoice_status: 'VOID',
    shipment_code: null,
    reserved_deltas_by_line: [3, -3],
  });
  expect((await getSkuDbState('C-A')).balance).toMatchObject({ h: 6, r: 0, q: 0, d: 0, available: 6 });

  await page.reload();
  await expect(page.getByText(/invoice gốc đã chuyển sang Void/)).toBeVisible();
  await page.getByRole('link', { name: cInvoiceCode, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/hoa-don/${cInvoiceCode}$`));
  await expect(page.getByText('Thời điểm hủy (Void)')).toBeVisible();

  // Hủy riêng một Draft 1 chai: không invoice, không movement
  await page.goto('/don-ban/tao');
  const unitDraft = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await unitDraft.selectOption((await unitDraft.locator('option', { hasText: /^C-A · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng (dòng 1)').fill('1');
  await page.getByRole('button', { name: 'Lưu Draft' }).click();
  await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=saved$/);
  const draftCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  await page.getByRole('button', { name: 'Hủy đơn hàng' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${draftCode}\\?notice=cancelled$`));

  const draftCancelled = await getOrderDbState(draftCode);
  expect(draftCancelled).toMatchObject({ status: 'CANCELLED', invoice_code: null, order_movements: 0 });
  await page.reload();
  await expect(page.getByText('Đơn chưa phát hành invoice.')).toBeVisible();
  await expect(page.getByText(/invoice gốc đã chuyển sang Void/)).toHaveCount(0);

  // Hủy thẳng từ Confirmed, độc lập với ca Packing.
  await page.goto('/don-ban/tao');
  const unitConfirmed = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await unitConfirmed.selectOption((await unitConfirmed.locator('option', { hasText: /^C-A · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng (dòng 1)').fill('3');
  await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
  await expect(page).toHaveURL(/notice=confirmed$/);
  const confirmedCode = await page.getByRole('heading', { level: 1 }).innerText();
  const confirmed = await getOrderDbState(confirmedCode);
  expect(confirmed).toMatchObject({ status: 'CONFIRMED', invoice_status: 'ISSUED' });
  await page.getByRole('button', { name: 'Hủy đơn hàng' }).click();
  await expect(page).toHaveURL(/notice=cancelled$/);
  await page.reload();
  expect(await getOrderDbState(confirmedCode)).toMatchObject({
    status: 'CANCELLED', invoice_code: confirmed.invoice_code, invoice_status: 'VOID',
    reserved_deltas_by_line: [3, -3], shipment_code: null,
  });
  await page.getByRole('link', { name: confirmed.invoice_code, exact: true }).click();
  await expect(page.getByText('Thời điểm hủy (Void)')).toBeVisible();
  console.log(JSON.stringify({ test: 'C1', cOrderCode, cInvoiceCode, draftCode, confirmedCode, confirmedInvoice: confirmed.invoice_code }));
});

test('M5 P1-P3: PO nhiều SKU (A 2 thùng x 10, B 9 gói), trả sửa, nhận 2 đợt và đóng sớm', async ({ page }) => {
  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  await roleSelect.selectOption('WAREHOUSE');
  await page.getByRole('link', { name: 'Đơn mua', exact: true }).click();
  await page.getByRole('link', { name: 'Tạo đề nghị mua' }).click();

  const poUnit1 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await poUnit1.selectOption((await poUnit1.locator('option', { hasText: /^P-A · .* — Thùng 10/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng đặt (dòng 1)').fill('1');

  await page.getByRole('button', { name: 'Thêm dòng SKU' }).click();
  const poUnit2 = page.getByLabel('Sản phẩm & quy cách (dòng 2)');
  await poUnit2.selectOption((await poUnit2.locator('option', { hasText: /^P-B · .* — Gói/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng đặt (dòng 2)').fill('9');

  await page.getByRole('button', { name: 'Lưu và trình duyệt' }).click();
  await expect(page).toHaveURL(/\/don-mua\/PO-\d+\?notice=submitted$/);
  const poCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

  // P1: Quản lý trả sửa -> Kho sửa A thành 2 thùng và trình lại -> Quản lý duyệt
  await roleSelect.selectOption('MANAGER');
  await page.reload();
  await page.getByLabel('Ghi chú phê duyệt hoặc lý do trả sửa (tùy chọn)').fill('Điều chỉnh P-A lên 2 thùng');
  await page.getByRole('button', { name: 'Trả sửa về Draft' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=returned$`));

  await roleSelect.selectOption('WAREHOUSE');
  await page.reload();
  await page.getByLabel('Số lượng đặt (dòng 1)').fill('2');
  await page.getByRole('button', { name: 'Cập nhật và trình duyệt' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=submitted$`));

  await roleSelect.selectOption('MANAGER');
  await page.reload();
  await page.getByRole('button', { name: 'Duyệt PO' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=approved$`));
  await expect(page.getByText('Đã duyệt, chờ gửi', { exact: true }).first()).toBeVisible();
  expect((await getSkuDbState('P-A')).balance).toMatchObject({ h: 0, available: 0, incoming: 0 });
  expect((await getSkuDbState('P-B')).balance).toMatchObject({ h: 0, available: 0, incoming: 0 });

  // Kho gửi NCC -> A đang về 20, B đang về 9, H vẫn 0
  await roleSelect.selectOption('WAREHOUSE');
  await page.reload();
  await page.getByRole('button', { name: 'Xác nhận đã gửi NCC' }).click();
  await expect(page).toHaveURL(/notice=sent$/);
  expect((await getSkuDbState('P-A')).balance).toMatchObject({ h: 0, available: 0, incoming: 20 });
  expect((await getSkuDbState('P-B')).balance).toMatchObject({ h: 0, available: 0, incoming: 9 });

  // P2 Đợt 1: A 1 thùng, B 3 gói
  await page.getByLabel('Số thực nhận (P-A)').fill('1');
  await page.getByLabel('Số thực nhận (P-B)').fill('3');
  await page.getByRole('button', { name: 'Ghi nhận phiếu nhập' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=received&receipt=GR-\\d+$`));
  await expect(page.getByText('Đã nhận một phần', { exact: true }).first()).toBeVisible();
  const receiptNotice = /\/don-mua\/PO-\d+\?notice=received&receipt=GR-\d+$/;
  const firstReceipt = new URL(page.url()).searchParams.get('receipt');
  expect((await getSkuDbState('P-A')).balance).toMatchObject({ h: 10, incoming: 10 });
  expect((await getSkuDbState('P-B')).balance).toMatchObject({ h: 3, incoming: 6 });

  // P2 Đợt 2: A 2 chai lẻ, B 2 gói
  const recvUnitA = page.getByLabel('Đơn vị nhận (P-A)');
  await recvUnitA.selectOption((await recvUnitA.locator('option', { hasText: /^Chai \(1 chai\)$/ }).getAttribute('value'))!);
  await page.getByLabel('Số thực nhận (P-A)').fill('2');
  await page.getByLabel('Số thực nhận (P-B)').fill('2');
  await page.getByRole('button', { name: 'Ghi nhận phiếu nhập' }).click();
  await expect(page).toHaveURL(url => receiptNotice.test(url.href) && url.searchParams.get('receipt') !== firstReceipt);
  const secondReceipt = new URL(page.url()).searchParams.get('receipt');

  const poAfterP2 = await getPoDbState(poCode);
  expect(poAfterP2.status).toBe('PARTIALLY_RECEIVED');
  expect(poAfterP2.receipts).toEqual([firstReceipt, secondReceipt]);
  expect(poAfterP2.receiptLines).toEqual([
    { receipt_code: firstReceipt, sku: 'P-A', received_base_qty: 10, correct_po_line: true, correct_sku: true },
    { receipt_code: firstReceipt, sku: 'P-B', received_base_qty: 3, correct_po_line: true, correct_sku: true },
    { receipt_code: secondReceipt, sku: 'P-A', received_base_qty: 2, correct_po_line: true, correct_sku: true },
    { receipt_code: secondReceipt, sku: 'P-B', received_base_qty: 2, correct_po_line: true, correct_sku: true },
  ]);
  expect(poAfterP2.lines).toEqual([
    { sku: 'P-A', ordered: 20, received: 12 },
    { sku: 'P-B', ordered: 9, received: 5 },
  ]);
  expect((await getSkuDbState('P-A')).balance).toMatchObject({ h: 12, incoming: 8 });
  expect((await getSkuDbState('P-B')).balance).toMatchObject({ h: 5, incoming: 4 });

  // P3 Đóng sớm PO -> Đang về A/B về 0, trang PO vẫn thấy chưa giao 8 / 4, H vẫn 12 / 5, không còn form nhận
  await page.getByRole('button', { name: 'Đóng sớm PO' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=closed$`));
  await expect(page.getByText('Đã đóng', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ghi nhận phiếu nhập' })).toHaveCount(0);

  const rowA = page.locator('tbody tr').filter({ hasText: 'P-A' });
  const rowB = page.locator('tbody tr').filter({ hasText: 'P-B' });
  await expect(rowA.locator('td[data-label="Chưa giao"]')).toHaveText('8 chai');
  await expect(rowA.locator('td[data-label="Đang về"]')).toHaveText('0 chai');
  await expect(rowB.locator('td[data-label="Chưa giao"]')).toHaveText('4 gói');
  await expect(rowB.locator('td[data-label="Đang về"]')).toHaveText('0 gói');

  const poAfterP3 = await getPoDbState(poCode);
  expect(poAfterP3.status).toBe('CLOSED');
  expect(poAfterP3.receipts).toEqual(poAfterP2.receipts);
  expect(poAfterP3.receiptLines).toEqual(poAfterP2.receiptLines);
  expect((await getSkuDbState('P-A')).balance).toMatchObject({ h: 12, incoming: 0 });
  expect((await getSkuDbState('P-B')).balance).toMatchObject({ h: 5, incoming: 0 });
  console.log(JSON.stringify({ test: 'P1-P3', poCode, receipts: poAfterP3.receipts }));
});

test('M5-02: Manager tìm được PO chờ duyệt sau 100 Draft mới hơn', async ({ page }) => {
  await page.goto('/');
  const role = page.getByLabel('Vai trò demo');
  await role.selectOption('WAREHOUSE');
  await expect(page.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
  await page.goto('/don-mua/tao?sku=P-OTHER');
  await page.getByRole('button', { name: 'Lưu và trình duyệt' }).click();
  await expect(page).toHaveURL(/\/don-mua\/PO-\d+\?notice=submitted$/);
  const code = await page.getByRole('heading', { level: 1 }).innerText();
  const pending = await getPoDbState(code);
  expect(pending).toMatchObject({ status: 'PENDING_APPROVAL', approved_by: null, sent_at: null });

  const db = await connectTestDb();
  try {
    const { rowCount } = await db.query(
      `WITH drafts AS (
         INSERT INTO purchase_orders (po_code, supplier_id, created_by, status, created_at)
         SELECT 'PO-QUEUE-DRAFT-' || n, po.supplier_id, po.created_by, 'DRAFT', po.created_at + interval '1 second'
         FROM purchase_orders po CROSS JOIN generate_series(1, 100) n WHERE po.id = $1
         RETURNING id
       )
       INSERT INTO purchase_order_items
         (purchase_order_id, product_unit_id, base_qty_per_unit_snapshot, input_qty, ordered_base_qty)
       SELECT drafts.id, line.product_unit_id, line.base_qty_per_unit_snapshot, line.input_qty, line.ordered_base_qty
       FROM drafts CROSS JOIN purchase_order_items line WHERE line.purchase_order_id = $1`,
      [pending.id],
    );
    expect(rowCount).toBe(100);
  } finally {
    await db.end();
  }

  await role.selectOption('MANAGER');
  await expect(page.getByRole('button', { name: 'Duyệt PO' })).toBeVisible();
  const queue = () => page.locator('section').filter({ has: page.getByRole('heading', { name: /^Hàng đợi duyệt đề nghị mua/ }) });
  for (const path of ['/', '/don-mua']) {
    await page.goto(path);
    await queue().getByRole('link', { name: code, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(code);
    await expect(page.getByRole('button', { name: 'Duyệt PO' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Duyệt PO' }).click();
  await expect(page).toHaveURL(/notice=approved$/);
  expect(await getPoDbState(code)).toMatchObject({
    status: 'PENDING_APPROVAL', approved_by: expect.any(String), sent_at: null, receipts: null,
  });
  expect((await getSkuDbState('P-OTHER')).balance).toMatchObject({ h: 0, available: 0, incoming: 0 });
  for (const path of ['/', '/don-mua']) {
    await page.goto(path);
    await expect(queue().getByRole('link', { name: code, exact: true })).toHaveCount(0);
  }
  console.log(JSON.stringify({ test: 'M5-02', code, newerDrafts: 100 }));
});
