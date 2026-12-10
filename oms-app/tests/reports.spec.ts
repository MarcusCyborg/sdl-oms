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

async function assertNoAxisLabelOverlap(page: Page, chartSelector: string) {
  const result = await page.evaluate(sel => {
    const labels = [...document.querySelectorAll(`${sel} svg text[data-axis="x"]`)];
    const boxes = labels
      .map(el => {
        const rect = el.getBoundingClientRect();
        return { text: el.textContent?.trim() ?? '', left: rect.left, right: rect.right, width: rect.width };
      })
      .filter(b => b.width > 0);
    for (let i = 1; i < boxes.length; i += 1) {
      if (boxes[i - 1].right + 1 > boxes[i].left) {
        return { ok: false, prev: boxes[i - 1], next: boxes[i] };
      }
    }
    return { ok: true, count: boxes.length };
  }, chartSelector);
  expect(result.ok, `Overlapping axis labels: ${JSON.stringify(result)}`).toBe(true);
}

test('Tổng quan 3 vai trò, phân quyền /bao-cao, tương thích URL, không nhảy cuộn Luồng kho, NXT và xuất CSV', async ({ page, browser }, testInfo) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await test.step('1. Sales: 31 nháp đủ tồn (vượt 30), tìm kiếm SKU không đổi KPI, phân trang hàng đợi và bị chặn /bao-cao', async () => {
    const salesCtx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const salesPage = await salesCtx.newPage();
      await salesPage.goto('/');
      await salesPage.getByLabel('Vai trò demo').selectOption('SALES');
      await expect(salesPage.getByRole('heading', { name: 'Tổng quan bán hàng' })).toBeVisible();
      await expect(salesPage.locator('#sku-table')).toHaveCount(0);

      const nav = salesPage.getByRole('navigation', { name: 'Màn hình làm việc' });
      await expect(nav.getByRole('link', { name: /Báo cáo/ })).toHaveCount(0);
      await expect(nav.getByRole('link', { name: 'Catalogue', exact: true })).toBeVisible();

      const readyCard = salesPage.locator('[data-kpi-id="sales-ready-drafts"]');
      await expect(readyCard).toContainText('31');
      await expect(salesPage.locator('[data-kpi-id="sales-shortage-drafts"]')).toContainText('1');
      await expect(salesPage.locator('[data-kpi-id="sales-blocked-orders"]')).toContainText('1');
      await expect(salesPage.locator('[data-kpi-id="sales-today-orders"]')).toContainText('3');

      await nav.getByRole('link', { name: 'Catalogue', exact: true }).click();
      await expect(salesPage).toHaveURL(/\/catalogue$/);
      await expect(salesPage.getByRole('heading', { name: 'Catalogue bán hàng' })).toBeVisible();
      await expect(salesPage.locator('[data-kpi-id="sales-ready-drafts"]')).toHaveCount(0);
      await salesPage.getByRole('textbox', { name: 'Tìm sản phẩm' }).fill('TST-A');
      await salesPage.getByRole('textbox', { name: 'Tìm sản phẩm' }).press('Enter');
      await expect(salesPage).toHaveURL(/\/catalogue\?q=TST-A$/);
      await expect(salesPage.locator('tbody tr')).toHaveCount(1);

      await salesPage.goto('/?q=TST-A');
      await expect(salesPage).toHaveURL(/\/catalogue\?q=TST-A$/);
      await salesPage.goto('/');
      await expect(salesPage.locator('[data-kpi-id="sales-ready-drafts"]')).toContainText('31');

      await salesPage.locator('[data-kpi-id="sales-ready-drafts"]').click();
      await expect(salesPage).toHaveURL(/\/don-ban\?queue=ready-drafts$/);
      await expect(salesPage.getByRole('heading', { name: /31 đơn/ })).toBeVisible();
      await expect(salesPage.locator('tbody tr')).toHaveCount(20);
      await salesPage.getByRole('link', { name: /Trang sau/ }).click();
      await expect(salesPage).toHaveURL(/page=2/);
      await expect(salesPage.locator('tbody tr')).toHaveCount(11);

      await salesPage.goto('/bao-cao');
      await expect(salesPage).toHaveURL(/\/$/);
      await expect(salesPage.getByRole('heading', { name: 'Báo cáo & đối soát' })).toHaveCount(0);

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
      await expect(whPage.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: /Báo cáo/ })).toHaveCount(0);

      await expect(whPage.locator('[data-kpi-id="wh-to-pack"]')).toContainText('4');
      await expect(whPage.locator('[data-kpi-id="wh-ready-dispatch"]')).toContainText('1');
      await expect(whPage.locator('[data-kpi-id="wh-blocked-orders"]')).toContainText('1');
      await expect(whPage.locator('[data-kpi-id="wh-po-receiving"]')).toContainText('1');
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

  await test.step('3. Manager: Tổng quan gọn, /bao-cao mặc định NXT, URL tương thích, không nhảy cuộn Luồng kho, Chứng từ và CSV', async () => {
    await page.goto('/?period=custom&from=2026-11-01&to=2026-11-30&grain=week');
    const roleSelect = page.getByLabel('Vai trò demo');
    await expect(roleSelect).toHaveValue('MANAGER');
    await expect(page.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Báo cáo & đối soát' })).toBeVisible();

    // Cần xử lý hiện tại gọn: PO=1, Hủy hỏng=3, SO bị chặn=1, SKU lệch=0 (ẩn mục 0), không lặp bảng hàng đợi inline
    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toContainText('1 PO');
    await expect(page.locator('[data-kpi-id="mgr-pending-exceptions"]')).toContainText('3 hồ sơ');
    await expect(page.locator('[data-kpi-id="mgr-blocked-orders"]')).toContainText('1 đơn');
    await expect(page.locator('[data-kpi-id="mgr-mismatch-skus"]')).toHaveCount(0);
    await expect(page.locator('#queue-pending-po')).toHaveCount(0);

    // Kết quả trong kỳ tháng 11/2026: 4 đơn (3 sỉ, 1 sàn), 1.000.000 ₫ (50,0% / 50,0%)
    await expect(page.locator('[data-kpi-id="dash-so-total"]')).toContainText('4');
    await expect(page.locator('[data-kpi-id="dash-so-wholesale"]')).toContainText('3');
    await expect(page.locator('[data-kpi-id="dash-so-ecommerce"]')).toContainText('1');
    await expect(page.locator('[data-kpi-id="dash-invoice-value"]')).toContainText(/1\.000\.000\s*₫/);
    await expect(page.locator('.share-card')).toContainText('50,0%');
    await assertNoAxisLabelOverlap(page, '.chart-card');
    await noOverflow(page);
    await page.screenshot({ path: testInfo.outputPath('home-manager.png') });

    // Bấm menu sidebar "Báo cáo & đối soát" -> giữ kỳ đang chọn và mở mặc định ở Nhập–xuất–tồn
    await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Báo cáo & đối soát' }).click();
    await expect(page).toHaveURL(/\/bao-cao\?period=custom&from=2026-11-01&to=2026-11-30/);
    await expect(page.getByRole('heading', { name: 'Báo cáo & đối soát' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Nhập–xuất–tồn' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Nhập–xuất–tồn' })).toHaveAttribute('aria-selected', 'true');
    // Không lặp biểu đồ Đơn bán hay Tỷ trọng hóa đơn hay Đang cần xử lý
    await expect(page.locator('.share-card')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Đang cần xử lý' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Số đơn bán/ })).toHaveCount(0);

    // Kiểm bảng NXT tháng 11/2026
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

    // Kiểm tra tải CSV khớp bảng + BOM + formula neutralization
    const csvRes = await page.request.get('/bao-cao/xuat?period=custom&from=2026-11-01&to=2026-11-30');
    expect(csvRes.status()).toBe(200);
    const csvBuf = await csvRes.body();
    expect(csvBuf[0]).toBe(0xef);
    expect(csvBuf[1]).toBe(0xbb);
    expect(csvBuf[2]).toBe(0xbf);
    const csvText = csvBuf.toString('utf8');
    expect(csvText).toContain('2026-11-01,2026-11-30,TST-A,"Nước test A, có dấu phẩy",Đang bán,chai,10,6,1,4,2,11');
    expect(csvText).toContain('"\'=SUM(A1), ""Báo cáo""\nDòng 2"');

    // Click SKU TST-A -> mở /sku/TST-A?...#nhat-ky và kiểm Back về NXT
    await rowA.getByRole('link', { name: 'TST-A', exact: true }).click();
    await expect(page).toHaveURL(/\/sku\/TST-A\?from=2026-11-01&to=2026-11-30&bucket=ON_HAND#nhat-ky$/);
    await expect(page.getByText(/5 dòng nhật ký trong bộ lọc/)).toBeVisible();
    const reconcileRow = page.locator('tbody tr').filter({ has: page.getByText('Tồn vật lý (H)', { exact: true }) });
    await expect(reconcileRow.locator('td')).toHaveText(['11 chai', '11 chai', '0 chai']);

    // Kiểm bảng tương thích URL cũ (Mục 5)
    await page.goto('/bao-cao?tab=ton-kho&period=custom&from=2026-11-01&to=2026-11-30&q=TST-A');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('tbody tr').first()).toContainText('TST-A');

    await page.goto('/bao-cao?tab=dieu-hanh&period=custom&from=2026-11-01&to=2026-11-30&chart=flow&metric=invoice#chi-tiet-bao-cao');
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('3 bản ghi');
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText(/1\.000\.000\s*₫/);
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('Void sau kỳ');

    await page.goto('/bao-cao?tab=dieu-hanh&period=custom&from=2026-11-01&to=2026-11-30&grain=week&channel=WHOLESALE');
    await expect(page).toHaveURL(/\/\?period=custom&from=2026-11-01&to=2026-11-30&grain=week&channel=WHOLESALE$/);
    await expect(page.locator('.share-bar')).toHaveCount(0);
    await expect(page.getByText(/Đang lọc riêng kênh Bán sỉ/)).toBeVisible();

    await page.goto('/bao-cao?tab=dieu-hanh&period=custom&from=2026-11-01&to=2026-11-30&chart=flow');
    await expect(page.getByRole('heading', { name: /Luồng nhập – xuất kho/ })).toBeVisible();
    await expect(page.getByText('+7 chai')).toBeVisible();
    await expect(page.getByText('−6 chai')).toBeVisible();
    await expect(page.locator('main').getByRole('link', { name: 'Đơn bán', exact: true })).toHaveCount(0);

    // Kiểm bảng số liệu Luồng kho
    await page.getByRole('button', { name: 'Xem bảng số liệu' }).click();
    await expect(page.locator('.chart-alt-table')).toBeVisible();

    // KIỂM NHẢY CUỘN trên Luồng kho ở 1440x900 (viewport height 540 để có đủ thanh cuộn trên trang)
    await page.setViewportSize({ width: 1440, height: 540 });
    await page.evaluate(() => {
      const el = document.querySelector('[data-flow-controls="true"]');
      if (el) el.scrollIntoView({ block: 'center' });
    });
    const flowControls = page.locator('[data-flow-controls="true"]');
    const beforeUnit = await flowControls.evaluate(el => ({
      top: el.getBoundingClientRect().top,
      scrollY: window.scrollY,
    }));
    expect(beforeUnit.scrollY).toBeGreaterThan(80);

    // 1) Đổi ĐVT chai -> gói tại chỗ
    await flowControls.getByRole('link', { name: /gói/i }).click();
    await expect(page.locator('.chart-legend').getByText('+3 gói')).toBeVisible();
    await expect(page).toHaveURL(/flowUnit=PACK/);
    const afterUnit = await flowControls.evaluate(el => ({
      top: el.getBoundingClientRect().top,
      scrollY: window.scrollY,
    }));
    expect(Math.abs(afterUnit.top - beforeUnit.top)).toBeLessThanOrEqual(8);

    // 2) Chọn 1 SKU trong dropdown
    const skuSelect = page.locator('#flow-sku-select');
    await skuSelect.focus();
    await skuSelect.selectOption('TST-A');
    await expect(page.locator('.chart-legend').getByText('+7 chai')).toBeVisible();
    await expect(page).toHaveURL(/flowSku=TST-A/);
    const afterSku = await flowControls.evaluate(el => ({
      top: el.getBoundingClientRect().top,
      scrollY: window.scrollY,
      focusedId: document.activeElement?.id ?? '',
    }));
    expect(Math.abs(afterSku.top - beforeUnit.top)).toBeLessThanOrEqual(8);
    expect(afterSku.focusedId).toBe('flow-sku-select');

    // 3) Xóa chọn SKU -> quay về Tất cả SKU
    await skuSelect.selectOption('');
    await expect(page.locator('.chart-legend').getByText('+7 chai')).toBeVisible();
    await expect(page).not.toHaveURL(/flowSku=/);
    const afterClearSku = await flowControls.evaluate(el => ({
      top: el.getBoundingClientRect().top,
      scrollY: window.scrollY,
    }));
    expect(Math.abs(afterClearSku.top - beforeUnit.top)).toBeLessThanOrEqual(8);

    // Reload giữ đúng bộ lọc; sang Chứng từ rồi Back quay về Luồng kho đúng phạm vi
    await page.reload();
    await expect(page.getByRole('heading', { name: /Luồng nhập – xuất kho/ })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole('link', { name: 'Xem chứng từ nhập', exact: true }).click();
    await expect(page).toHaveURL(/tab=chung-tu.*metric=flow_in/);
    await expect(page.locator('#chi-tiet-bao-cao')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/tab=luong-kho/);

    // Kiểm tab Chứng từ: đủ các loại + kỳ trống + khoảng ngày sai
    await page.goto('/bao-cao?tab=chung-tu&period=custom&from=2026-11-01&to=2026-11-30');
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('4 bản ghi');
    await page.locator('.doc-type-strip').getByRole('link', { name: /Phiếu nhập/ }).click();
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('3 bản ghi');
    await page.locator('.doc-type-strip').getByRole('link', { name: /Phiếu xuất/ }).click();
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('1 bản ghi');

    // Kỳ trống (tháng 09/2026) -> 0 bản ghi, nút Trở về Tổng quan giữ kỳ tháng 9
    await page.locator('#report-from').fill('2026-09-01');
    await page.locator('#report-to').fill('2026-09-30');
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('0 bản ghi');
    await expect(page.getByRole('link', { name: 'Trở về Tổng quan' })).toHaveAttribute('href', /from=2026-09-01&to=2026-09-30/);

    // Khoảng ngày không hợp lệ -> hiện lỗi inline
    await page.locator('#report-from').fill('2026-11-20');
    await page.locator('#report-to').fill('2026-11-10');
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Khoảng ngày không hợp lệ' })).toBeVisible();

    // Kiểm tra responsive 1440, 1024, 390 không tràn ngang và không chồng nhãn trục
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const url of [
        '/?period=custom&from=2026-11-01&to=2026-11-30&grain=day',
        '/bao-cao?tab=luong-kho&period=custom&from=2026-11-01&to=2026-11-30&grain=day',
        '/bao-cao?tab=ton-kho&period=custom&from=2026-11-01&to=2026-11-30',
      ]) {
        await page.goto(url);
        await noOverflow(page);
        if (!url.includes('ton-kho')) {
          await assertNoAxisLabelOverlap(page, '.chart-card');
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Đổi vai ngay trên /bao-cao -> thoát ngay khỏi /bao-cao
    await page.goto('/bao-cao?tab=luong-kho');
    await page.getByLabel('Vai trò demo').selectOption('SALES');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: 'Tổng quan bán hàng' })).toBeVisible();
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
    await page.goto('/bao-cao?tab=chung-tu&period=this_week&metric=invoice');
    await expect(page.locator('#chi-tiet-bao-cao')).toBeVisible();
  });

  expect(errors).toEqual([]);
});
