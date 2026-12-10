import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { unzipXlsxEntries } from '../lib/export/xlsx.ts';
import { connectTestDb, testWebUrl } from '../scripts/test-db-target.mjs';

test.beforeAll(async ({}, testInfo) => {
  expect(testInfo.project.name).toBe('exports-managed-edge');
  expect(testInfo.project.use.baseURL).toBe(testWebUrl());
  const client = await connectTestDb();
  await client.end();
});

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function parseXlsxResponse(res: APIResponse) {
  expect(res.status()).toBe(200);
  const ct = res.headers()['content-type'] ?? '';
  expect(ct).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const buf = Buffer.from(await res.body());
  expect(buf[0]).toBe(0x50);
  expect(buf[1]).toBe(0x4b);
  return unzipXlsxEntries(buf);
}

test('Xuất Excel (.xlsx), bản in PDF chứng từ, phân quyền vai trò và mobile 390px', async ({ page, browser }, testInfo) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  const client = await connectTestDb();
  let sampleInvoiceCode = '';
  let sampleOrderCode = '';
  let sampleReceiptCode = '';
  let sampleShipmentCode = '';
  try {
    const { rows: [inv] } = await client.query<{ invoice_code: string; order_code: string }>(
      `SELECT i.invoice_code, o.order_code
       FROM invoices i
       JOIN sales_orders o ON o.id = i.sales_order_id
       ORDER BY i.issued_at DESC, i.invoice_code DESC
       LIMIT 1`,
    );
    sampleInvoiceCode = inv.invoice_code;
    sampleOrderCode = inv.order_code;

    const { rows: [gr] } = await client.query<{ receipt_code: string }>(
      `SELECT receipt_code FROM goods_receipts ORDER BY received_at DESC, receipt_code DESC LIMIT 1`,
    );
    sampleReceiptCode = gr.receipt_code;

    const { rows: [shp] } = await client.query<{ shipment_code: string }>(
      `SELECT shipment_code FROM shipments ORDER BY dispatched_at DESC, shipment_code DESC LIMIT 1`,
    );
    sampleShipmentCode = shp.shipment_code;
  } finally {
    await client.end();
  }

  expect(sampleInvoiceCode).toBeTruthy();
  expect(sampleReceiptCode).toBeTruthy();
  expect(sampleShipmentCode).toBeTruthy();

  await test.step('1. Manager: 6 endpoint .xlsx hợp lệ, chống formula injection và đủ sheet', async () => {
    await page.goto('/');
    await expect(page.getByLabel('Vai trò demo')).toHaveValue('MANAGER');
    await expect(page.getByRole('link', { name: /Xuất Excel kho/ })).toBeVisible();

    // Sổ theo dõi kho 3 sheets (có TST-CSV được escape '=SUM(A1))
    const whEntries = await parseXlsxResponse(await page.request.get('/ton-kho/xuat'));
    const whWorkbook = whEntries.get('xl/workbook.xml') ?? '';
    expect(whWorkbook).toContain('Ton_kho_va_Hang_huy');
    expect(whWorkbook).toContain('Nhat_ky_Xuat_Nhap_Huy');
    expect(whWorkbook).toContain('Theo_doi_theo_ngay');
    const whSheet1 = whEntries.get('xl/worksheets/sheet1.xml') ?? '';
    expect(whSheet1).toContain('TST-A');
    expect(whSheet1).toContain('&apos;=SUM(A1)');
    expect(whSheet1).not.toContain('₫');

    // Lọc nhật ký SKU riêng (/sku/TST-A)
    const skuEntries = await parseXlsxResponse(
      await page.request.get('/ton-kho/xuat?sku=TST-A&from=2026-11-01&to=2026-11-30&bucket=ON_HAND'),
    );
    const skuSheet2 = skuEntries.get('xl/worksheets/sheet2.xml') ?? '';
    expect(skuSheet2).toContain('TST-A');
    expect(skuSheet2).not.toContain('TST-B');

    // Báo cáo quản trị format=xlsx
    const rptEntries = await parseXlsxResponse(
      await page.request.get('/bao-cao/xuat?format=xlsx&period=custom&from=2026-11-01&to=2026-11-30'),
    );
    const rptSheet1 = rptEntries.get('xl/worksheets/sheet1.xml') ?? '';
    expect(rptSheet1).toContain('TST-A');
    expect(rptSheet1).toContain('&apos;=SUM(A1)');

    // Danh sách đơn bán (.xlsx)
    const soEntries = await parseXlsxResponse(await page.request.get('/don-ban/xuat'));
    const soWorkbook = soEntries.get('xl/workbook.xml') ?? '';
    expect(soWorkbook).toContain('Danh_sach_don_ban');
    expect(soWorkbook).toContain('Chi_tiet_dong_hang');
    const soSheet1 = soEntries.get('xl/worksheets/sheet1.xml') ?? '';
    expect(soSheet1).toContain(sampleOrderCode);
    expect(soSheet1).toContain('Tổng tiền (VND)');

    // Invoice (.xlsx)
    const invEntries = await parseXlsxResponse(await page.request.get(`/hoa-don/${sampleInvoiceCode}/xuat`));
    const invSheet1 = invEntries.get('xl/worksheets/sheet1.xml') ?? '';
    expect(invSheet1).toContain(sampleInvoiceCode);
    expect(invSheet1).toContain('G-CHOICE BY LNS CORPORATION');

    // Phiếu nhập (.xlsx)
    const grEntries = await parseXlsxResponse(await page.request.get(`/phieu-nhap/${sampleReceiptCode}/xuat`));
    const grSheet1 = grEntries.get('xl/worksheets/sheet1.xml') ?? '';
    expect(grSheet1).toContain('INVENTORY IN MONITOR');
    expect(grSheet1).toContain(sampleReceiptCode);

    // Phiếu xuất (.xlsx)
    const shpEntries = await parseXlsxResponse(await page.request.get(`/phieu-xuat/${sampleShipmentCode}/xuat`));
    const shpSheet1 = shpEntries.get('xl/worksheets/sheet1.xml') ?? '';
    expect(shpSheet1).toContain('INVENTORY OUT MONITOR');
    expect(shpSheet1).toContain(sampleShipmentCode);
    expect(shpSheet1).not.toContain('₫');
  });

  await test.step('2. Phân quyền: Kho không lộ tiền/₫ trên màn hình & file xuất; Sales không tải /ton-kho/xuat', async () => {
    const whCtx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const whPage = await whCtx.newPage();
      await whPage.goto('/');
      await whPage.getByLabel('Vai trò demo').selectOption('WAREHOUSE');
      await expect(whPage.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
      await expect(whPage.getByRole('link', { name: /Xuất Excel kho/ })).toBeVisible();
      await expect(whPage.locator('main')).not.toContainText('₫');

      // Kho tải /don-ban/xuat -> không có cột tiền / ₫
      const whSoEntries = await parseXlsxResponse(await whPage.request.get('/don-ban/xuat'));
      const whSoSheet1 = whSoEntries.get('xl/worksheets/sheet1.xml') ?? '';
      const whSoSheet2 = whSoEntries.get('xl/worksheets/sheet2.xml') ?? '';
      expect(whSoSheet1).not.toContain('Tổng tiền');
      expect(whSoSheet1).not.toContain('₫');
      expect(whSoSheet2).not.toContain('Đơn giá');
      expect(whSoSheet2).not.toContain('₫');

      // Kho bị chặn 403 trên /hoa-don/[code]/xuat và /bao-cao/xuat
      const invForbidden = await whPage.request.get(`/hoa-don/${sampleInvoiceCode}/xuat`);
      expect(invForbidden.status()).toBe(403);
      const rptForbidden = await whPage.request.get('/bao-cao/xuat?format=xlsx&period=this_month');
      expect(rptForbidden.status()).toBe(403);
    } finally {
      await whCtx.close();
    }

    const salesCtx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const salesPage = await salesCtx.newPage();
      await salesPage.goto('/');
      await salesPage.getByLabel('Vai trò demo').selectOption('SALES');
      await expect(salesPage.getByRole('heading', { name: 'Tổng quan bán hàng' })).toBeVisible();
      await expect(salesPage.getByRole('link', { name: /Xuất Excel kho/ })).toHaveCount(0);

      await salesPage.goto('/catalogue');
      await expect(salesPage.getByRole('heading', { name: 'Catalogue bán hàng' })).toBeVisible();
      await expect(salesPage.getByRole('link', { name: /Xuất Excel kho/ })).toHaveCount(0);

      const whForbidden = await salesPage.request.get('/ton-kho/xuat');
      expect(whForbidden.status()).toBe(403);

      // Sales tải được Excel đơn bán và hóa đơn
      await parseXlsxResponse(await salesPage.request.get('/don-ban/xuat'));
      await parseXlsxResponse(await salesPage.request.get(`/hoa-don/${sampleInvoiceCode}/xuat`));
    } finally {
      await salesCtx.close();
    }
  });

  await test.step('3. Xem mẫu bản in A4, media print (Dark & Light) và không tràn ngang 390x844', async () => {
    await page.goto(`/hoa-don/${sampleInvoiceCode}`);
    await page.getByRole('button', { name: 'Xem mẫu bản in' }).click();
    const invVoucher = page.locator('.print-voucher-wrap');
    await expect(invVoucher).toBeVisible();
    await expect(invVoucher).toContainText('G-CHOICE BY LNS CORPORATION');
    await expect(invVoucher).toContainText(sampleInvoiceCode);
    await expect(invVoucher).toContainText('Ship to');
    await expect(invVoucher).toContainText('Bill to');

    // Kiểm tra chế độ in (@media print) ẩn sidebar/topbar và hiện voucher nền sáng
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.locator('.topbar')).toBeHidden();
    await expect(invVoucher).toBeVisible();
    await page.emulateMedia({ media: 'screen' });

    await page.goto(`/phieu-nhap/${sampleReceiptCode}?preview=1`);
    await expect(page.locator('.print-voucher-wrap')).toContainText('INVENTORY IN MONITOR');
    await expect(page.locator('.print-voucher-wrap')).toContainText('APPROVED BY');

    await page.goto(`/phieu-xuat/${sampleShipmentCode}?preview=1`);
    await expect(page.locator('.print-voucher-wrap')).toContainText('INVENTORY OUT MONITOR');
    await expect(page.locator('.print-voucher-wrap')).toContainText('TOTAL');

    // Kiểm tra responsive 390x844 trên toàn bộ trang có nút xuất
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [
      '/',
      '/don-ban',
      `/don-ban/${sampleOrderCode}`,
      `/hoa-don/${sampleInvoiceCode}?preview=1`,
      `/phieu-nhap/${sampleReceiptCode}?preview=1`,
      `/phieu-xuat/${sampleShipmentCode}?preview=1`,
      '/sku/TST-A',
      '/phieu-nhap',
      '/hang-hong',
      '/bao-cao?tab=ton-kho',
    ]) {
      await page.goto(url);
      await noOverflow(page);
    }
  });

  expect(errors).toEqual([]);
});
