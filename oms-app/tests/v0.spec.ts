import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';

async function inventorySnapshot() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows } = await client.query(`SELECT m.id, m.qty_delta, m.movement_type, m.balance_bucket, m.ref_id,
      gr.receipt_code, b.on_hand_qty, b.reserved_qty, b.quarantine_qty, b.returned_damaged_qty
      FROM stock_movements m JOIN inventory_balances b ON b.product_id = m.product_id
      LEFT JOIN goods_receipts gr ON gr.id = m.ref_id AND m.ref_type = 'GOODS_RECEIPT'
      ORDER BY m.id`);
    return rows;
  } finally { await client.end(); }
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('V0: vai trò, cùng SKU/phiếu, số dư và nhật ký giữ nguyên', async ({ page, browser }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const original = await inventorySnapshot();
  expect(original).toHaveLength(1);
  expect(original[0]).toMatchObject({ receipt_code: 'GR-OPEN-S', qty_delta: 10, movement_type: 'STOCK_IN', balance_bucket: 'ON_HAND',
    on_hand_qty: 10, reserved_qty: 0, quarantine_qty: 0, returned_damaged_qty: 0 });

  await page.goto('/');
  const role = page.getByLabel('Vai trò demo');
  await expect(role).toHaveValue('MANAGER');
  await expect(page.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('manager.png') });
  const position = await role.boundingBox();

  const traceSku = async (expectedRole: string, searchLabel = 'Tìm SKU hoặc tên sản phẩm', expectedQueryUrl = /[?&]q=S-NUOC$/, backLabel?: string) => {
    const search = page.getByRole('textbox', { name: searchLabel });
    await search.fill('S-NUOC');
    await search.press('Enter');
    await expect(page).toHaveURL(expectedQueryUrl);
    await page.getByRole('link', { name: 'Nước uống đóng chai' }).click();
    await expect(page.getByRole('heading', { name: 'Nước uống đóng chai' })).toBeVisible();
    if (backLabel) {
      await expect(page.locator('main .back-link', { hasText: backLabel })).toHaveAttribute('href', '/catalogue?q=S-NUOC');
    }
    await expect(page.getByText('S-NUOC', { exact: true })).toBeVisible();
    for (const [name, amount] of [['Tồn vật lý (H)', 10], ['Đã giữ (R)', 0], ['Cách ly (Q)', 0], ['Hoàn hỏng (D)', 0]]) {
      const row = page.locator('tbody tr').filter({ has: page.getByText(String(name), { exact: true }) });
      await expect(row.locator('td')).toHaveText([`${amount} chai`, `${amount} chai`, '0 chai']);
    }
    await expect(page.locator('.metric-band > div').filter({ has: page.getByText('Khả dụng', { exact: true }) }).locator('dd')).toHaveText('10 chai');
    await expect(page.locator('.metric-band > div').filter({ has: page.getByText('Đang về', { exact: true }) }).locator('dd')).toHaveText('0 chai');
    await expect(page.getByText('1 dòng nhật ký')).toBeVisible();
    await expect(page.getByText('STOCK_IN / ON_HAND')).toBeVisible();
    await expect(page.getByText('+10 chai')).toBeVisible();
    await noOverflow(page);
    await expect(role).toHaveValue(expectedRole);
    await page.screenshot({ path: testInfo.outputPath(`sku-${expectedRole.toLowerCase()}.png`), fullPage: true });
    await page.getByRole('link', { name: 'GR-OPEN-S', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'GR-OPEN-S' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'PO-OPEN-S' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'S-NUOC' })).toBeVisible();
    await expect(page.locator('td[data-label="Số nhận"]')).toHaveText('10 chai');
    await noOverflow(page);
    if (expectedRole === 'WAREHOUSE') await page.screenshot({ path: testInfo.outputPath('receipt.png'), fullPage: true });
    await page.getByRole('link', { name: 'Xem nhật ký kho' }).click();
    await expect(page).toHaveURL(/\/sku\/S-NUOC#nhat-ky$/);
    await expect(page.getByText('+10 chai')).toBeVisible();
  };

  await test.step('Quản lý: tra SKU, phiếu, nhật ký và PO nguồn', async () => {
    await traceSku('MANAGER');
    await page.getByRole('link', { name: 'GR-OPEN-S', exact: true }).click();
    await page.getByRole('link', { name: 'PO-OPEN-S' }).click();
    await expect(page.getByRole('heading', { name: 'PO-OPEN-S' })).toBeVisible();
    await expect(page.getByText('Đã đóng', { exact: true })).toBeVisible();
    await expect(page.locator('td[data-label="Đang về"]')).toHaveText('0 chai');
    await page.getByRole('link', { name: 'OMS SDL — Trang chính' }).click();
    await expect(page.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
  });

  const changeRoleWithKeyboard = async (expected: string) => {
    await role.focus();
    await expect(role).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(role).toHaveValue(expected);
  };

  await test.step('Sales: chuyển bằng bàn phím, Tổng quan bán hàng, mở Catalogue và cùng chứng từ', async () => {
    await changeRoleWithKeyboard('SALES');
    await expect(page.getByRole('heading', { name: 'Tổng quan bán hàng' })).toBeVisible();
    await expect(page.locator('#sku-table')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Tạo đơn bán' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Tra cứu sản phẩm' })).toBeVisible();
    expect(await role.boundingBox()).toEqual(position);
    const nav = page.getByRole('navigation', { name: 'Màn hình làm việc' });
    await expect(nav.getByRole('link', { name: 'Tổng quan bán hàng' })).toHaveAttribute('aria-current', 'page');

    await nav.getByRole('link', { name: 'Đơn bán', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Chưa có đơn bán' })).toBeVisible();
    await page.getByRole('link', { name: 'Mở catalogue' }).click();
    await expect(page).toHaveURL(/\/catalogue$/);
    await expect(page.getByRole('heading', { name: 'Catalogue bán hàng' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Catalogue', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Tổng quan bán hàng' })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByText(/6\.000\s*₫/)).toBeVisible();

    await traceSku('SALES', 'Tìm sản phẩm', /\/catalogue\?q=S-NUOC$/, 'Catalogue');
    await expect(nav.getByRole('link', { name: 'Catalogue', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('link', { name: 'OMS SDL — Trang chính' }).click();
    await expect(page.getByRole('heading', { name: 'Tổng quan bán hàng' })).toBeVisible();
  });

  await test.step('Kho: chuyển bằng bàn phím, hàng chờ trống, giữ vai trò sau tải lại', async () => {
    await changeRoleWithKeyboard('WAREHOUSE');
    await expect(page.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
    expect(await role.boundingBox()).toEqual(position);
    await page.getByRole('link', { name: 'Hàng chờ soạn', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Chưa có đơn chờ soạn' })).toBeVisible();
    await page.getByRole('link', { name: 'Xem tồn vật lý' }).click();
    await expect(page.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
    await page.reload();
    await expect(role).toHaveValue('WAREHOUSE');
    await expect(page.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
    await traceSku('WAREHOUSE');
  });

  await test.step('Phiên mới về Admin và không thay đổi nhật ký PostgreSQL', async () => {
    const fresh = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      const independent = await fresh.newPage();
      await independent.goto('/');
      await expect(independent.getByLabel('Vai trò demo')).toHaveValue('MANAGER');
      await expect(independent.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeVisible();
      await expect(role).toHaveValue('WAREHOUSE');
    } finally { await fresh.close(); }
    expect(await inventorySnapshot()).toEqual(original);
    expect(errors).toEqual([]);
  });
});
