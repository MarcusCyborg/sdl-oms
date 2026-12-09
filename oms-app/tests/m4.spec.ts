import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';

async function getSkuDbState(sku: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows: [row] } = await client.query(
      `SELECT p.id, p.sku, p.reorder_point,
         b.on_hand_qty AS h, b.reserved_qty AS r, b.quarantine_qty AS q, b.returned_damaged_qty AS d,
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty) AS available
       FROM products p JOIN inventory_balances b ON b.product_id = p.id
       WHERE p.sku = $1`,
      [sku],
    );
    const { rows: movements } = await client.query(
      `SELECT movement_type, balance_bucket, qty_delta, ref_type
       FROM stock_movements WHERE product_id = $1 ORDER BY created_at ASC, id ASC`,
      [row.id],
    );
    return { balance: row, movements };
  } finally {
    await client.end();
  }
}

async function getOrderDbState(orderCode: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows: [order] } = await client.query(
      `SELECT o.id, o.order_code, o.channel, o.external_order_ref, o.status, o.total_amount,
         inv.invoice_code, inv.status AS invoice_status, inv.total_amount AS invoice_total,
         shp.shipment_code, shp.carrier_method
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

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('M4 trình duyệt: chuỗi S1 -> S2 -> S3, X2 gửi lặp và từ chối sai vai trò', async ({ page, browser }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  let wholesaleOrderCode = '';
  let wholesaleInvoiceCode = '';
  let wholesaleShipmentCode = '';
  let ecomOrderCode = '';

  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  await test.step('S1: Sales tạo đơn sỉ 4 chai M4-NUOC (10.000 đ/chai), lưu Draft rồi xác nhận', async () => {
    await roleSelect.selectOption('SALES');
    await expect(page.getByRole('heading', { name: 'Catalogue bán hàng' })).toBeVisible();

    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    await expect(page).toHaveURL(/\/don-ban\/tao$/);
    await expect(page.getByRole('heading', { name: 'Tạo đơn bán' })).toBeVisible();

    await page.getByLabel('Kênh bán').selectOption('WHOLESALE');
    const unitSelect = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    const m4OptionValue = await unitSelect.locator('option', { hasText: 'M4-NUOC · Nước đóng chai M4 — Chai' }).getAttribute('value');
    expect(m4OptionValue).toBeTruthy();
    await unitSelect.selectOption(m4OptionValue!);
    await page.getByLabel('Số lượng (dòng 1)').fill('4');
    await expect(page.getByLabel('Đơn giá (dòng 1)')).toHaveValue('10000');

    await noOverflow(page);
    await page.getByRole('button', { name: 'Lưu Draft' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=saved$/);

    wholesaleOrderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
    await expect(page.getByText('Chưa cấp invoice (chỉ lập khi xác nhận)')).toBeVisible();

    const draftDb = await getOrderDbState(wholesaleOrderCode);
    expect(draftDb.status).toBe('DRAFT');
    expect(draftDb.invoice_code).toBeNull();

    // Sai vai trò thử xác nhận từ tab khác: mở tab thứ 2 đổi sang WAREHOUSE, tab 1 bấm xác nhận
    const secondContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      // Kiểm chứng sai vai trò trên chính session hiện tại: chuyển sang WAREHOUSE rồi thử thao tác không có quyền ở UI,
      // hoặc ở tab 2 (cùng context) chuyển role sang WAREHOUSE trong lúc tab 1 vẫn giữ nút Draft!
      const tab2 = await page.context().newPage();
      await tab2.goto(`/don-ban/${wholesaleOrderCode}`);
      await tab2.getByLabel('Vai trò demo').selectOption('WAREHOUSE');
      await expect(tab2.getByLabel('Vai trò demo')).toHaveValue('WAREHOUSE');
      await tab2.close();

      await page.getByRole('button', { name: 'Xác nhận đơn' }).click();
      await expect(page.getByText('Chỉ vai trò Sales Staff mới được xác nhận đơn bán.')).toBeVisible();
      const stillDraft = await getOrderDbState(wholesaleOrderCode);
      expect(stillDraft.status).toBe('DRAFT');
      expect(stillDraft.invoice_code).toBeNull();
    } finally {
      await secondContext.close();
    }

    // Chuyển lại SALES và xác nhận thật
    await roleSelect.selectOption('SALES');
    await page.reload();
    await page.getByRole('button', { name: 'Xác nhận đơn' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${wholesaleOrderCode}\\?notice=confirmed$`));
    await expect(page.getByText('Đã xác nhận đơn hàng')).toBeVisible();

    const confirmedDb = await getOrderDbState(wholesaleOrderCode);
    expect(confirmedDb.status).toBe('CONFIRMED');
    expect(confirmedDb.invoice_status).toBe('ISSUED');
    expect(Number(confirmedDb.invoice_total)).toBe(40000);
    expect(confirmedDb.shipment_code).toBeNull();
    wholesaleInvoiceCode = confirmedDb.invoice_code;

    // Mở Invoice chỉ đọc
    await page.getByRole('link', { name: wholesaleInvoiceCode }).click();
    await expect(page.getByRole('heading', { name: wholesaleInvoiceCode })).toBeVisible();
    await expect(page.getByText(/40\.000\s*₫/).first()).toBeVisible();
    await noOverflow(page);

    // Mở SKU M4-NUOC kiểm tra H=10, R=4, V=6 và KHÔNG có cảnh báo ngưỡng (10 >= 7)
    await page.goto('/sku/M4-NUOC');
    await expect(page.getByText('Cảnh báo dưới ngưỡng nhập')).toHaveCount(0);
    await expect(page.locator('.metric-band > div').filter({ has: page.getByText('Khả dụng', { exact: true }) }).locator('dd')).toHaveText('6 chai');
    await expect(page.getByRole('link', { name: wholesaleInvoiceCode })).toBeVisible();

    const skuState = await getSkuDbState('M4-NUOC');
    expect(skuState.balance).toMatchObject({ h: 10, r: 4, q: 0, d: 0, available: 6 });
  });

  await test.step('S2: Sales tạo đơn sàn mua 7 khi còn 6 khả dụng -> thiếu 1, Sales & Kho đều thấy', async () => {
    await page.getByRole('link', { name: 'Đơn bán', exact: true }).click();
    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    await page.getByLabel('Kênh bán').selectOption('ECOMMERCE');
    await page.getByLabel('Mã đơn sàn tham chiếu').fill('S-SAN');

    const unitSelect = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    const m4OptionValue = await unitSelect.locator('option', { hasText: 'M4-NUOC · Nước đóng chai M4 — Chai' }).getAttribute('value');
    await unitSelect.selectOption(m4OptionValue!);
    await page.getByLabel('Số lượng (dòng 1)').fill('7');

    await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?shortage=1$/);
    ecomOrderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
    await expect(page.getByText(/thiếu 1 chai/i).first()).toBeVisible();
    await expect(page.getByText('Chưa cấp invoice (chỉ lập khi xác nhận)')).toBeVisible();

    const ecomDb = await getOrderDbState(ecomOrderCode);
    expect(ecomDb.status).toBe('DRAFT');
    expect(ecomDb.invoice_code).toBeNull();
    const skuAfterS2 = await getSkuDbState('M4-NUOC');
    expect(skuAfterS2.balance).toMatchObject({ h: 10, r: 4, q: 0, d: 0, available: 6 });

    // Đổi sang Kho kiểm tra nhìn thấy đơn thiếu 1 và thấy đúng mã đơn sỉ đã xác nhận
    await roleSelect.selectOption('WAREHOUSE');
    await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Hàng chờ soạn', exact: true }).click();
    await expect(page.getByRole('link', { name: wholesaleOrderCode, exact: true })).toBeVisible();
    await expect(page.getByText('Đơn nháp đang thiếu hàng')).toBeVisible();
    await expect(page.getByRole('link', { name: ecomOrderCode, exact: true })).toBeVisible();
    await expect(page.getByText('Thiếu 1 chai')).toBeVisible();
  });

  await test.step('S3: Kho Packing -> Bàn giao (thử gửi lặp 2 tab) -> Phiếu xuất -> Giao thành công -> Mở SKU', async () => {
    await page.getByRole('link', { name: wholesaleOrderCode, exact: true }).click();
    await expect(page.getByRole('heading', { name: wholesaleOrderCode })).toBeVisible();

    await page.getByRole('button', { name: 'Chuyển sang Đang soạn (Packing)' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${wholesaleOrderCode}\\?notice=packing$`));

    // Mở thêm tab 2 ở cùng trạng thái Packing để kiểm tra gửi lặp trên UI
    const secondTab = await page.context().newPage();
    await secondTab.goto(`/don-ban/${wholesaleOrderCode}`);
    await expect(secondTab.getByRole('button', { name: 'Bàn giao vận chuyển' })).toBeVisible();

    await page.getByLabel('Phương thức vận chuyển').fill('Xe tải nội bộ');
    await page.getByLabel('Mã vận chuyển (tùy chọn)').fill('VDN-S3-01');
    await page.getByRole('button', { name: 'Bàn giao vận chuyển' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${wholesaleOrderCode}\\?notice=dispatched$`));

    // Tab 2 gửi lặp bàn giao từ form cũ
    await secondTab.getByLabel('Phương thức vận chuyển').fill('Xe tải nội bộ');
    await secondTab.getByRole('button', { name: 'Bàn giao vận chuyển' }).click();
    await expect(secondTab).toHaveURL(new RegExp(`/don-ban/${wholesaleOrderCode}\\?notice=already-dispatched$`));
    await expect(secondTab.getByText('Đơn đã được bàn giao trước đó')).toBeVisible();
    await secondTab.close();

    const shippedDb = await getOrderDbState(wholesaleOrderCode);
    expect(shippedDb.status).toBe('SHIPPED');
    expect(shippedDb.shipment_code).toBeTruthy();
    wholesaleShipmentCode = shippedDb.shipment_code;

    const skuAfterShip = await getSkuDbState('M4-NUOC');
    expect(skuAfterShip.balance).toMatchObject({ h: 6, r: 0, q: 0, d: 0, available: 6 });

    // Mở phiếu xuất, kiểm tra cảnh báo dưới ngưỡng (6 < 7) và đánh dấu giao thành công
    await page.getByRole('link', { name: wholesaleShipmentCode, exact: true }).first().click();
    await expect(page.getByRole('heading', { name: wholesaleShipmentCode })).toBeVisible();
    await expect(page.getByText('Cảnh báo dưới ngưỡng nhập sau xuất')).toBeVisible();
    await expect(page.getByText('-4 chai').first()).toBeVisible();
    await expect(page.getByText(ecomOrderCode)).toHaveCount(0);
    await noOverflow(page);

    await page.getByRole('button', { name: 'Đánh dấu giao thành công' }).click();
    await expect(page).toHaveURL(new RegExp(`/phieu-xuat/${wholesaleShipmentCode}\\?notice=completed$`));
    await expect(page.getByText('Hoàn tất', { exact: true }).first()).toBeVisible();

    const completedDb = await getOrderDbState(wholesaleOrderCode);
    expect(completedDb.status).toBe('COMPLETED');
    const skuAfterComplete = await getSkuDbState('M4-NUOC');
    expect(skuAfterComplete.balance).toMatchObject({ h: 6, r: 0, q: 0, d: 0, available: 6 });
    expect(skuAfterComplete.movements).toHaveLength(4);

    // Từ phiếu xuất bấm về nhật ký SKU M4-NUOC và kiểm tra lần vết đầy đủ
    await page.getByRole('link', { name: 'Xem nhật ký kho' }).click();
    await expect(page).toHaveURL(/\/sku\/M4-NUOC#nhat-ky$/);
    await expect(page.getByText('Cảnh báo dưới ngưỡng nhập')).toBeVisible();
    await expect(page.getByRole('link', { name: wholesaleOrderCode, exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: wholesaleInvoiceCode, exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: wholesaleShipmentCode, exact: true }).first()).toBeVisible();
    await noOverflow(page);
  });

  await test.step('Kiểm tra hiển thị màn hình hẹp 390x844 trên các trang M4', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [
      '/',
      '/don-ban',
      `/don-ban/${wholesaleOrderCode}`,
      `/hoa-don/${wholesaleInvoiceCode}`,
      `/phieu-xuat/${wholesaleShipmentCode}`,
      '/sku/M4-NUOC',
    ]) {
      await page.goto(url);
      await noOverflow(page);
    }
    await roleSelect.selectOption('SALES');
    await page.goto('/don-ban/tao');
    await noOverflow(page);
  });

  console.log(JSON.stringify({
    wholesaleOrderCode,
    wholesaleInvoiceCode,
    wholesaleShipmentCode,
    ecomOrderCode,
  }));
  expect(errors).toEqual([]);
});
