import { expect, test, type Page } from '@playwright/test';
import { connectTestDb, testWebUrl } from '../scripts/test-db-target.mjs';

const EXPECTED_SKUS = [
  'LNS217',
  'LNS233',
  'LNS246',
  'LNS247',
  'LNS259',
  'LNS260',
  'LNS264',
  'LNS269',
  'LNS274',
  'LNS_F2003',
  'LNS_F2014',
  'LNS_F2015',
].sort();

test.beforeAll(async ({}, testInfo) => {
  expect(testInfo.project.name).toBe('dashboard-reset-managed-edge');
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

test('Dashboard Manager 12 tuần, phân quyền, LNS259 CSV, và nghiệm thu khôi phục demo 2 vòng', async ({ page, browser }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await test.step('1. Dashboard Manager mặc định kỳ 21/09–09/12/2026 theo tuần, 38=20+18, tỷ trọng 47,2%/52,8%, drilldown và responsive', async () => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
    await expect(page.getByText(/Kỳ 21\/09\/2026 – 09\/12\/2026/).first()).toBeVisible();

    await expect(page.locator('[data-kpi-id="dash-so-total"]')).toContainText('38');
    await expect(page.locator('[data-kpi-id="dash-so-wholesale"]')).toContainText('20');
    await expect(page.locator('[data-kpi-id="dash-so-ecommerce"]')).toContainText('18');
    await expect(page.locator('[data-kpi-id="dash-invoice-value"]')).toContainText(/27\.721\.750\s*₫/);
    await expect(page.locator('[data-kpi-id="dash-invoice-wholesale"]')).toContainText('47,2%');
    await expect(page.locator('[data-kpi-id="dash-invoice-wholesale"]')).toContainText('15 hóa đơn');
    await expect(page.locator('[data-kpi-id="dash-invoice-ecommerce"]')).toContainText('52,8%');
    await expect(page.locator('[data-kpi-id="dash-invoice-ecommerce"]')).toContainText('15 hóa đơn');

    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toContainText('2 PO');
    await expect(page.locator('[data-kpi-id="mgr-pending-exceptions"]')).toContainText('2 hồ sơ');
    await expect(page.locator('[data-kpi-id="mgr-blocked-orders"]')).toContainText('1 đơn');
    await expect(page.locator('#queue-pending-po')).toHaveCount(0);

    // Nhãn tuần không chồng nhau ở 1440px, không bắt desktop cuộn ngang 12 tuần và bảng số liệu có đủ 12 tuần (tuần 4 = 0 đơn)
    await assertNoAxisLabelOverlap(page, '.chart-card');
    expect(await page.locator('.chart-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.locator('svg text.chart-axis-caption')).toContainText('Tuần bắt đầu');

    await page.getByRole('button', { name: 'Xem bảng số liệu' }).click();
    const chartTable = page.locator('.chart-alt-table');
    await expect(chartTable).toBeVisible();
    await expect(chartTable.locator('tbody tr')).toHaveCount(12);
    await expect(chartTable.locator('tbody tr').nth(3)).toContainText('12/10/2026 – 18/10/2026');
    await expect(chartTable.locator('tbody tr').nth(3)).toContainText('0 đơn');

    const grouping = page.getByRole('group', { name: 'Gộp số đơn trên biểu đồ' });
    await grouping.getByRole('link', { name: 'Theo tháng' }).click();
    await expect(chartTable.locator('tbody tr')).toHaveCount(4);
    await expect(page.locator('[data-kpi-id="dash-so-total"]')).toContainText('38');
    await grouping.getByRole('link', { name: 'Theo tuần' }).click();
    await expect(chartTable.locator('tbody tr')).toHaveCount(12);
    for (const [sku, unit] of [['LNS217', 'lon'], ['LNS233', 'ly'], ['LNS269', 'hộp']]) {
      await expect(page.locator('#sku-table tbody tr').filter({ hasText: sku }).locator('td[data-label="Tồn vật lý"]')).toContainText(unit);
    }

    // Bấm "Xem đơn tuần này" của tuần 1 -> mở thẳng Chứng từ khớp đúng tuần 1 (4 bản ghi)
    await chartTable.locator('tbody tr').first().getByRole('link', { name: 'Xem đơn tuần này' }).click();
    await expect(page).toHaveURL(/\/bao-cao\?tab=chung-tu.*from=2026-09-21&to=2026-12-09.*metric=so.*drillFrom=2026-09-21&drillTo=2026-09-27/);
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('4 bản ghi');

    // Bấm "20 đơn sỉ" trên dashboard -> ra đúng 20 đơn sỉ
    await page.goto('/');
    await page.locator('[data-kpi-id="dash-so-wholesale"]').click();
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('20 bản ghi');

    // Bấm dòng "Đơn sàn" trong tỷ trọng hóa đơn -> ra đúng 15 hóa đơn sàn
    await page.goto('/');
    await page.locator('[data-kpi-id="dash-invoice-ecommerce"]').click();
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText('15 bản ghi');
    await expect(page.locator('#chi-tiet-bao-cao')).toContainText(/14\.634\.750\s*₫/);

    // Thử kỳ trống trên Dashboard -> hiện thông báo trống, nhưng hàng đợi Hiện tại vẫn giữ 2 PO
    await page.goto('/?period=custom&from=2026-09-01&to=2026-09-15&grain=week');
    await expect(page.getByText('Không có giao dịch đơn bán trong kỳ đã chọn')).toBeVisible();
    await expect(page.getByText('Chưa có giá trị hóa đơn trong kỳ')).toBeVisible();
    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toContainText('2 PO');

    // Kiểm tra 1024px và mobile 390x844 không tràn ngang và không chồng nhãn tuần
    for (const vp of [
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');
      await noOverflow(page);
      await assertNoAxisLabelOverlap(page, '.chart-card');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('2. Sang Đối soát tồn kho giữ nguyên kỳ, đủ 12 SKU, LNS259 = 73 gói trên web & CSV', async () => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Báo cáo & đối soát' }).click();
    await expect(page).toHaveURL(/\/bao-cao$/);

    await page.getByLabel(/Hiện cả SKU bằng 0/).check();
    await page.getByRole('button', { name: 'Lọc bảng' }).click();

    const skuCodes = await page.locator('tbody tr th a.code').allTextContents();
    expect(skuCodes.map(s => s.trim()).sort()).toEqual(EXPECTED_SKUS);

    await page.getByLabel('Tìm SKU hoặc tên trong bảng Nhập-Xuất-Tồn').fill('LNS259');
    await page.getByRole('button', { name: 'Lọc bảng' }).click();
    const row259 = page.locator('tbody tr').filter({ hasText: 'LNS259' });
    await expect(row259.locator('td[data-label="H đầu kỳ"]')).toHaveText('24');
    await expect(row259.locator('td[data-label="Nhập mua"]')).toContainText('+108');
    await expect(row259.locator('td[data-label="Hoàn tốt"]')).toContainText('+2');
    await expect(row259.locator('td[data-label="Xuất bán"]')).toContainText('−59');
    await expect(row259.locator('td[data-label="Hủy hỏng tại kho"]')).toContainText('−2');
    await expect(row259.locator('td[data-label="H cuối kỳ"]')).toHaveText('73');

    const csvRes = await page.request.get('/bao-cao/xuat?period=custom&from=2026-09-21&to=2026-12-09&q=LNS259');
    expect(csvRes.status()).toBe(200);
    const csvText = (await csvRes.body()).toString('utf8');
    expect(csvText).toContain('2026-09-21,2026-12-09,LNS259,Nui thẳng cao cấp Meizan 400g,Đang bán,gói,24,108,2,59,2,73');
  });

  await test.step('3. Phân quyền & CSRF: Sales/Kho không thấy nút và bị chặn server; GET/thiếu CSRF bị chặn', async () => {
    for (const r of ['SALES', 'WAREHOUSE'] as const) {
      const ctx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
      try {
        const p = await ctx.newPage();
        await p.goto('/');
        await p.getByLabel('Vai trò demo').selectOption(r);
        await expect(p.getByRole('button', { name: 'Reset demo' })).toHaveCount(0);
        await p.goto('/cong-cu-demo');
        await expect(p.getByText('Không có quyền truy cập Công cụ demo')).toBeVisible();
        await expect(p.getByRole('button', { name: 'Khôi phục demo' })).toHaveCount(0);

        const postRes = await p.request.post('/api/demo/reset', {
          headers: { 'X-OMS-CSRF': '1', Origin: testInfo.project.use.baseURL! },
          data: { requestId: crypto.randomUUID() },
        });
        expect(postRes.status()).toBe(403);
      } finally {
        await ctx.close();
      }
    }

    const getRes = await page.request.get('/api/demo/reset');
    expect(getRes.status()).toBe(405);

    const noCsrfRes = await page.request.post('/api/demo/reset', {
      data: { requestId: crypto.randomUUID() },
    });
    expect(noCsrfRes.status()).toBe(403);
  });

  await test.step('4. Diễn lại 2 lần: mở hàng đợi PO -> duyệt PO-0009 & PO-0010 -> reset -> duyệt lại; tạo đơn thử & reset lần 2', async () => {
    await page.goto('/');
    await page.locator('[data-kpi-id="mgr-pending-po"]').click();
    await expect(page).toHaveURL(/\/don-mua\?queue=pending-approval$/);
    await expect(page.locator('tbody tr th a.code')).toHaveText(['PO-0009', 'PO-0010']);

    const staleCtx = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const stalePage = await staleCtx.newPage();
    await stalePage.goto('/');
    await stalePage.getByLabel('Vai trò demo').selectOption('SALES');
    await stalePage.goto('/don-ban/tao');
    await expect(stalePage.locator('input[name="datasetEpoch"]')).toHaveValue('1');

    for (const code of ['PO-0009', 'PO-0010']) {
      await page.goto(`/don-mua/${code}`);
      await page.getByRole('button', { name: 'Duyệt PO' }).click();
      await expect(page).toHaveURL(new RegExp(`/don-mua/${code}\\?notice=approved$`));
    }

    await page.goto('/');
    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toHaveCount(0);

    await page.getByRole('button', { name: 'Reset demo' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Khôi phục bộ mẫu 12 tuần? Thao tác thử của tất cả người dùng bản demo sẽ mất.');
    await dialog.getByRole('button', { name: 'Giữ nguyên' }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'Reset demo' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Khôi phục demo' }).click();
    await expect(page.getByText('Khôi phục bộ mẫu demo thành công')).toBeVisible({ timeout: 20000 });

    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toContainText('2 PO');

    await page.goto('/don-mua/PO-0009');
    await page.getByRole('button', { name: 'Duyệt PO' }).click();
    await expect(page).toHaveURL(/\/don-mua\/PO-0009\?notice=approved$/);

    await stalePage.getByRole('button', { name: 'Lưu Draft' }).click();
    await expect(stalePage.getByText(/Dữ liệu demo vừa được khôi phục về mốc ban đầu/)).toBeVisible();
    await staleCtx.close();

    await page.goto('/');
    await page.getByLabel('Vai trò demo').selectOption('SALES');
    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-0039\?notice=confirmed$/);

    await page.getByLabel('Vai trò demo').selectOption('MANAGER');
    await page.getByRole('button', { name: 'Reset demo' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Khôi phục demo' }).click();
    await expect(page.getByText('Khôi phục bộ mẫu demo thành công')).toBeVisible({ timeout: 20000 });

    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('[data-kpi-id="dash-so-total"]')).toContainText('38');
    await expect(page.locator('[data-kpi-id="mgr-pending-po"]')).toContainText('2 PO');

    await page.getByLabel('Vai trò demo').selectOption('SALES');
    await page.goto('/don-ban/tao');
    await page.getByRole('button', { name: 'Lưu Draft' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-0039\?notice=saved$/);
  });

  expect(errors).toEqual([]);
});
