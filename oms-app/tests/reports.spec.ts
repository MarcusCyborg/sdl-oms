import { expect, test, type Page } from '@playwright/test';
import { connectTestDb, testWebUrl } from '../scripts/test-db-target.mjs';

test.beforeAll(async ({}, testInfo) => {
  expect(testInfo.project.name).toBe('reports-managed-edge');
  expect(testInfo.project.use.baseURL).toBe(testWebUrl());
  const client = await connectTestDb();
  await client.end();
});

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('Tổng quan 3 vai trò, phân quyền /bao-cao, biểu đồ, NXT, lọc nhật ký SKU và xuất CSV', async ({ page, browser }, testInfo) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await test.step('1. Sales: 31 nháp đủ tồn (vượt 30), tìm kiếm SKU không đổi KPI, phân trang hàng đợi và bị chặn /bao-cao', async () => {
    const salesCtx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const salesPage = await salesCtx.newPage();
      await salesPage.goto('/');
      await salesPage.getByLabel('Vai trò demo').selectOption('SALES');
      await expect(salesPage.getByRole('heading', { name: 'Catalogue bán hàng' })).toBeVisible();

      // Không có mục Báo cáo trên sidebar của Sales
      await expect(salesPage.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Báo cáo' })).toHaveCount(0);

      // KPI strips: 31 ready drafts, 1 shortage draft, 1 blocked, 3 today
      const readyCard = salesPage.locator('[data-kpi-id="sales-ready-drafts"]');
      await expect(readyCard).toContainText('31');
      await expect(salesPage.locator('[data-kpi-id="sales-shortage-drafts"]')).toContainText('1');
      await expect(salesPage.locator('[data-kpi-id="sales-blocked-orders"]')).toContainText('1');
      await expect(salesPage.locator('[data-kpi-id="sales-today-orders"]')).toContainText('3');

      // Tìm SKU không làm đổi KPI toàn kho
      await salesPage.getByRole('textbox', { name: 'Tìm SKU hoặc tên sản phẩm' }).fill('TST-A');
      await salesPage.getByRole('textbox', { name: 'Tìm SKU hoặc tên sản phẩm' }).press('Enter');
      await expect(salesPage).toHaveURL(/\?q=TST-A$/);
      await expect(salesPage.locator('[data-kpi-id="sales-ready-drafts"]')).toContainText('31');

      // Bấm KPI 31 nháp đủ tồn -> mở trang lọc & phân trang (trang 1: 20, trang 2: 11)
      await salesPage.locator('[data-kpi-id="sales-ready-drafts"]').click();
      await expect(salesPage).toHaveURL(/\/don-ban\?queue=ready-drafts$/);
      await expect(salesPage.getByRole('heading', { name: /31 đơn/ })).toBeVisible();
      await expect(salesPage.locator('tbody tr')).toHaveCount(20);
      await salesPage.getByRole('link', { name: /Trang sau/ }).click();
      await expect(salesPage).toHaveURL(/page=2/);
      await expect(salesPage.locator('tbody tr')).toHaveCount(11);

      // Truy cập thẳng /bao-cao hoặc /bao-cao/xuat bị chặn
      await salesPage.goto('/bao-cao');
      await expect(salesPage).toHaveURL(/\/$/);
      await expect(salesPage.getByRole('heading', { name: 'Báo cáo quản trị' })).toHaveCount(0);

      const csvRes = await salesPage.request.get('/bao-cao/xuat?period=custom&from=2026-11-01&to=2026-11-30');
      expect(csvRes.status()).toBe(403);
      expect(await csvRes.text()).not.toContain('TST-A');
      await salesPage.screenshot({ path: testInfo.outputPath('home-sales.png') });
    } finally {
      await salesCtx.close();
    }
  });

  await test.step('2. Kho: hàng đợi đúng ưu tiên, không lộ tiền và bị chặn /bao-cao', async () => {
    const whCtx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const whPage = await whCtx.newPage();
      await whPage.goto('/');
      await whPage.getByLabel('Vai trò demo').selectOption('WAREHOUSE');
      await expect(whPage.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
      await expect(whPage.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Báo cáo' })).toHaveCount(0);

      await expect(whPage.locator('[data-kpi-id="wh-to-pack"]')).toContainText('4');
      await expect(whPage.locator('[data-kpi-id="wh-ready-dispatch"]')).toContainText('1');
      await expect(whPage.locator('[data-kpi-id="wh-blocked-orders"]')).toContainText('1');
      await expect(whPage.locator('[data-kpi-id="wh-po-receiving"]')).toContainText('1');
      // Không gửi số tiền VND lên màn Kho
      await expect(whPage.locator('main')).not.toContainText('₫');

      await whPage.goto('/bao-cao');
      await expect(whPage).toHaveURL(/\/$/);
      const csvRes = await whPage.request.get('/bao-cao/xuat?period=custom&from=2026-11-01&to=2026-11-30');
      expect(csvRes.status()).toBe(403);
      await whPage.screenshot({ path: testInfo.outputPath('home-warehouse.png') });
    } finally {
      await whCtx.close();
    }
  });

  await test.step('3. Manager: Tổng quan + /bao-cao Điều hành, biểu đồ, drilldown, NXT, lọc nhật ký SKU và CSV', async () => {
    await page.goto('/');
    const roleSelect = page.getByLabel('Vai trò demo');
    await expect(roleSelect).toHaveValue('MANAGER');
    await expect(page.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toContainText('1');
    await expect(page.locator('[data-kpi-id="mgr-pending-exceptions"]')).toContainText('3');
    await expect(page.locator('[data-kpi-id="mgr-blocked-orders"]')).toContainText('1');
    await expect(page.locator('[data-kpi-id="mgr-mismatch-skus"]')).toContainText('0');
    await noOverflow(page);
    await page.screenshot({ path: testInfo.outputPath('home-manager.png') });

    // Mở Báo cáo quản trị kỳ tháng 11/2026
    await page.goto('/bao-cao?tab=dieu-hanh&period=custom&from=2026-11-01&to=2026-11-30&grain=week');
    await expect(page.getByRole('heading', { name: 'Báo cáo quản trị' })).toBeVisible();
    await expect(page.getByText('Kỳ đã chốt')).toBeVisible();

    await expect(page.locator('[data-kpi-id="report-so"]')).toContainText('4');
    await expect(page.locator('[data-kpi-id="report-so"]')).toContainText('Bán sỉ: 3 · Đơn sàn: 1');
    await expect(page.locator('[data-kpi-id="report-invoice"]')).toContainText(/1\.000\.000\s*₫/);
    await expect(page.locator('[data-kpi-id="report-invoice"]')).toContainText('không phải tiền đã thu');
    await expect(page.locator('[data-kpi-id="report-gr"]')).toContainText('3');
    await expect(page.locator('[data-kpi-id="report-shp"]')).toContainText('1');
    await expect(page.locator('.share-card')).toContainText('50.0%');

    await page.screenshot({ path: testInfo.outputPath('report-executive-desktop.png'), fullPage: true });

    // Chuyển biểu đồ sang Luồng kho (trục 0) và kiểm bảng số liệu thay thế
    await page.getByRole('link', { name: 'Luồng kho', exact: true }).click();
    await expect(page).toHaveURL(/chart=flow/);
    await expect(page.getByText('+7 chai')).toBeVisible();
    await expect(page.getByText('−6 chai')).toBeVisible();

    await page.getByRole('button', { name: 'Xem bảng số liệu' }).click();
    await expect(page.locator('.chart-alt-table')).toBeVisible();

    // Chuyển sang gói -> tách ĐVT, không cộng với chai
    await page.locator('.flow-scope-units').getByRole('link', { name: /gói/i }).click();
    await expect(page.locator('.chart-legend').getByText('+3 gói')).toBeVisible();

    // Drill-down từ KPI hóa đơn -> thấy đúng 3 hóa đơn cộng 1.000.000đ
    await page.locator('[data-kpi-id="report-invoice"]').click();
    await expect(page).toHaveURL(/metric=invoice/);
    const drillSection = page.locator('#chi-tiet-bao-cao');
    await expect(drillSection).toContainText('3 bản ghi');
    await expect(drillSection).toContainText(/1\.000\.000\s*₫/);
    await expect(drillSection).toContainText('Void sau kỳ');

    // Kỳ trống (tháng 09/2026) -> hiển thị 0, "Chưa có giá trị hóa đơn trong kỳ", nhưng "Hiện tại – không đổi theo kỳ" giữ nguyên!
    await page.locator('#report-from').fill('2026-09-01');
    await page.locator('#report-to').fill('2026-09-30');
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    await expect(page.locator('[data-kpi-id="report-so"]')).toContainText('0');
    await expect(page.getByText('Chưa có giá trị hóa đơn trong kỳ')).toBeVisible();
    const currentPanel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Đang cần xử lý' }) });
    await expect(currentPanel).toContainText('Hiện tại – không đổi theo kỳ');
    await expect(currentPanel).toContainText('1 PO');
    await expect(currentPanel).toContainText('3 hồ sơ');

    // Khoảng ngày không hợp lệ -> hiện lỗi inline cạnh bộ lọc
    await page.locator('#report-from').fill('2026-11-20');
    await page.locator('#report-to').fill('2026-11-10');
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Khoảng ngày không hợp lệ' })).toBeVisible();

    // Tab Nhập-xuất-tồn tháng 11/2026
    await page.goto('/bao-cao?tab=ton-kho&period=custom&from=2026-11-01&to=2026-11-30');
    const rowA = page.locator('tbody tr').filter({ hasText: 'TST-A' });
    await expect(rowA.locator('td[data-label="H đầu kỳ"]')).toHaveText('10');
    await expect(rowA.locator('td[data-label="Nhập mua"]')).toContainText('+6');
    await expect(rowA.locator('td[data-label="Hoàn tốt"]')).toContainText('+1');
    await expect(rowA.locator('td[data-label="Xuất bán"]')).toContainText('−4');
    await expect(rowA.locator('td[data-label="Hủy hỏng tại kho"]')).toContainText('−2');
    await expect(rowA.locator('td[data-label="H cuối kỳ"]')).toHaveText('11');

    const rowStill = page.locator('tbody tr').filter({ hasText: 'TST-STILL' });
    await expect(rowStill).toContainText('Ngừng bán');
    await expect(rowStill.locator('td[data-label="H đầu kỳ"]')).toHaveText('8');
    await expect(rowStill.locator('td[data-label="H cuối kỳ"]')).toHaveText('8');
    await expect(page.locator('tbody tr').filter({ hasText: 'TST-ZERO' })).toHaveCount(0);

    await page.screenshot({ path: testInfo.outputPath('report-nxt-desktop.png'), fullPage: true });

    // Kiểm tra tải CSV trực tiếp khớp bảng và có BOM + bảo vệ công thức
    const csvRes = await page.request.get('/bao-cao/xuat?period=custom&from=2026-11-01&to=2026-11-30');
    expect(csvRes.status()).toBe(200);
    const csvBuf = await csvRes.body();
    expect(csvBuf[0]).toBe(0xef);
    expect(csvBuf[1]).toBe(0xbb);
    expect(csvBuf[2]).toBe(0xbf);
    const csvText = csvBuf.toString('utf8');
    expect(csvText).toContain('2026-11-01,2026-11-30,TST-A,"Nước test A, có dấu phẩy",Đang bán,chai,10,6,1,4,2,11');
    expect(csvText).toContain('"\'=SUM(A1), ""Báo cáo""\nDòng 2"');

    // Click SKU TST-A -> mở /sku/TST-A?from=2026-11-01&to=2026-11-30&bucket=ON_HAND#nhat-ky và thực sự lọc nhật ký!
    await rowA.getByRole('link', { name: 'TST-A', exact: true }).click();
    await expect(page).toHaveURL(/\/sku\/TST-A\?from=2026-11-01&to=2026-11-30&bucket=ON_HAND#nhat-ky$/);
    await expect(page.getByText(/5 dòng nhật ký trong bộ lọc/)).toBeVisible();
    // Bảng Đối chiếu sổ kho vẫn đối chiếu toàn lịch sử = 11 chai & Khớp sổ
    const reconcileRow = page.locator('tbody tr').filter({ has: page.getByText('Tồn vật lý (H)', { exact: true }) });
    await expect(reconcileRow.locator('td')).toHaveText(['11 chai', '11 chai', '0 chai']);

    // Kiểm tra mobile 390x844 không tràn ngang
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [
      '/',
      '/bao-cao?tab=dieu-hanh&period=custom&from=2026-11-01&to=2026-11-30&grain=week',
      '/bao-cao?tab=ton-kho&period=custom&from=2026-11-01&to=2026-11-30',
    ]) {
      await page.goto(url);
      await noOverflow(page);
      if (url.includes('dieu-hanh')) {
        await page.screenshot({ path: testInfo.outputPath('report-executive-mobile.png'), fullPage: true });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Đổi vai ngay trên /bao-cao -> thoát ngay khỏi /bao-cao, không lưu nội dung Manager
    await page.goto('/bao-cao?tab=dieu-hanh');
    await page.getByLabel('Vai trò demo').selectOption('SALES');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Catalogue bán hàng' })).toBeVisible();
  });

  await test.step('4. Cập nhật số liệu sau thao tác nghiệp vụ mới (Sales xác nhận thêm 1 đơn nháp)', async () => {
    await page.goto('/');
    await expect(page.locator('[data-kpi-id="sales-ready-drafts"]')).toContainText('31');
    await page.locator('#queue-ready-drafts tbody tr').first().getByRole('link', { name: 'Mở để xác nhận' }).click();
    await page.getByRole('button', { name: 'Xác nhận đơn' }).click();
    await expect(page).toHaveURL(/\?notice=confirmed$/);

    await page.goto('/');
    await expect(page.locator('[data-kpi-id="sales-ready-drafts"]')).toContainText('30');

    await page.getByLabel('Vai trò demo').selectOption('MANAGER');
    await page.goto('/bao-cao?tab=dieu-hanh&period=this_week');
    await expect(page.locator('[data-kpi-id="report-invoice"]')).toBeVisible();
  });

  expect(errors).toEqual([]);
});
