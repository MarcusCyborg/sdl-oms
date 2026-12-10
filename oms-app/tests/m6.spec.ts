import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { connectTestDb, testDbTarget, testWebUrl, verifyTestDb } from '../scripts/test-db-target.mjs';
import { createDamageRecord, createSalesReturn, writeOffDamageRecord } from '../lib/returns-damage';
import { confirmSalesOrder, createDraftOrder, dispatchSalesOrder, startPackingOrder } from '../lib/sales-dispatch';
import { approvePurchaseOrder, createPurchaseOrder, receiveGoodsReceipt, sendPurchaseOrder, submitPurchaseOrder } from '../lib/purchasing';

test.beforeAll(async ({}, testInfo) => {
  expect(testInfo.project.name).toBe('m6-managed-edge');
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
         (b.on_hand_qty - b.quarantine_qty - b.reserved_qty) AS available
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
      `SELECT o.id, o.order_code, o.status, o.total_amount,
         inv.id AS invoice_id, inv.invoice_code, inv.status AS invoice_status, inv.total_amount AS invoice_total, inv.voided_at,
         shp.id AS shipment_id, shp.shipment_code,
         sr.id AS return_id, sr.return_code,
         (SELECT jsonb_agg(jsonb_build_object('lineId', soi.id, 'baseQty', soi.base_qty, 'reservedQty', COALESCE((
           SELECT SUM(sm.qty_delta)::int FROM stock_movements sm WHERE sm.sales_order_item_id = soi.id AND sm.balance_bucket = 'RESERVED'
         ), 0)) ORDER BY soi.id) FROM sales_order_items soi WHERE soi.sales_order_id = o.id) AS line_holds
       FROM sales_orders o
       LEFT JOIN invoices inv ON inv.sales_order_id = o.id
       LEFT JOIN shipments shp ON shp.sales_order_id = o.id
       LEFT JOIN sales_returns sr ON sr.shipment_id = shp.id
       WHERE o.order_code = $1`,
      [orderCode],
    );
    return order;
  } finally {
    await client.end();
  }
}

async function getDamageDbState(damageCode: string) {
  const client = await connectTestDb();
  try {
    const { rows: [dmg] } = await client.query(
      `SELECT dmg.id, dmg.damage_code, dmg.qty_base, dmg.reason, dmg.status, dmg.approved_by, dmg.resolved_at, p.sku
       FROM damage_records dmg
       JOIN products p ON p.id = dmg.product_id
       WHERE dmg.damage_code = $1`,
      [damageCode],
    );
    return dmg;
  } finally {
    await client.end();
  }
}

async function getPoDbReason(poCode: string) {
  const client = await connectTestDb();
  try {
    const { rows: [po] } = await client.query(
      'SELECT po_code, status, reason FROM purchase_orders WHERE po_code = $1',
      [poCode],
    );
    return po;
  } finally {
    await client.end();
  }
}

async function getReturnDbState(returnCode: string) {
  const client = await connectTestDb();
  try {
    const { rows: [ret] } = await client.query(
      `SELECT sr.id, sr.return_code, sr.status, sr.damaged_written_off_by, sr.damaged_written_off_at,
         COALESCE(SUM(sri.sellable_base_qty), 0)::int AS total_sellable,
         COALESCE(SUM(sri.damaged_base_qty), 0)::int AS total_damaged
       FROM sales_returns sr
       LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
       WHERE sr.return_code = $1
       GROUP BY sr.id`,
      [returnCode],
    );
    return ret;
  } finally {
    await client.end();
  }
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function expectHistoricalRelease(page: Page, damageCode: string, orderCode: string, lineId: string, status: string, outcome: string) {
  await page.goto(`/hang-hong/${damageCode}`);
  await page.reload();
  const line = page.getByRole('row').filter({ has: page.getByRole('cell', { name: status, exact: true }) });
  await expect(line.getByRole('link', { name: orderCode, exact: true })).toBeVisible();
  await expect(line).toContainText(lineId);
  await expect(line.locator('[data-label="Bị nhả bởi hồ sơ"]')).toHaveText('-3 chai');
  await expect(line.locator('[data-label="Đang giữ hiện tại"]')).toHaveText('0 chai');
  await expect(line.locator('[data-label="Còn thiếu"]')).toHaveText('—');
  await expect(line.locator('[data-label="Lý do chặn xuất"]')).toHaveText(outcome);
  await expect(page.getByText(/Có đơn bán bị thiếu giữ|bấm giữ bù|có thể bàn giao/i)).toHaveCount(0);
}

async function createConfirmAndDeliver(page: Page, roleSelect: ReturnType<Page['getByLabel']>, sku: string, qtyStr: string) {
  await roleSelect.selectOption('SALES');
  await page.getByRole('link', { name: 'Đơn bán', exact: true }).click();
  await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
  await page.getByLabel('Kênh bán').selectOption('WHOLESALE');
  const unit = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await unit.selectOption((await unit.locator('option', { hasText: new RegExp(`^${sku} · .* — Chai`) }).getAttribute('value'))!);
  await page.getByLabel('Số lượng (dòng 1)').fill(qtyStr);
  await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
  await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
  const orderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

  await roleSelect.selectOption('WAREHOUSE');
  await page.reload();
  await page.getByRole('button', { name: 'Chuyển sang Đang soạn (Packing)' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${orderCode}\\?notice=packing$`));
  await page.getByRole('button', { name: 'Bàn giao vận chuyển' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${orderCode}\\?notice=dispatched$`));
  await page.getByRole('button', { name: 'Đánh dấu giao thành công' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${orderCode}\\?notice=completed$`));
  return orderCode;
}

test('M6 R1->R2: trả sau xuất (R-A), tất toán khu hoàn, nhận một phần (R-PART) và 2 phiếu trả cùng SKU (R-MULTI)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  let raOrderCode = '';
  let raInvoiceCode = '';
  let raShipmentCode = '';
  let raReturnCode = '';

  await test.step('R1 trên R-A: xuất 4 -> H=4, R=0; nhận trả 3 tốt + 1 hỏng -> H=7, D=1, V=7, Returned, invoice giữ nguyên', async () => {
    raOrderCode = await createConfirmAndDeliver(page, roleSelect, 'R-A', '4');
    const afterShip = await getOrderDbState(raOrderCode);
    raInvoiceCode = afterShip.invoice_code;
    raShipmentCode = afterShip.shipment_code;
    expect((await getSkuDbState('R-A')).balance).toMatchObject({ h: 4, r: 0, q: 0, d: 0, available: 4 });

    await page.getByRole('link', { name: raShipmentCode, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/phieu-xuat/${raShipmentCode}$`));

    // Kiểm tra form cũ sau đổi vai: tab khác đổi sang SALES, form cũ trên tab 1 bấm trả phải bị từ chối
    const tab2 = await page.context().newPage();
    try {
      await tab2.goto('/');
      await tab2.getByLabel('Vai trò demo').selectOption('SALES');
      await expect(tab2.getByRole('heading', { name: 'Tổng quan bán hàng' })).toBeVisible();

      const snapBefore = await getSkuDbState('R-A');
      await page.getByLabel('Hàng tốt nhập lại (R-A)').fill('3');
      await page.getByLabel('Hàng hoàn hỏng (R-A)').fill('1');
      await page.getByRole('button', { name: 'Ghi nhận trả hàng' }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Không thể ghi nhận trả hàng' }))
        .toContainText('Chỉ vai trò Warehouse Staff mới được ghi nhận trả hàng sau xuất.');
      expect(await getSkuDbState('R-A')).toEqual(snapBefore);

      await tab2.getByLabel('Vai trò demo').selectOption('WAREHOUSE');
      await expect(tab2.getByRole('heading', { name: 'Tồn kho vật lý', exact: true })).toBeVisible();
    } finally {
      await tab2.close();
    }

    await page.reload();
    await page.getByLabel('Hàng tốt nhập lại (R-A)').fill('3');
    await page.getByLabel('Hàng hoàn hỏng (R-A)').fill('1');
    await page.getByLabel('Lý do trả (R-A)').fill('1 chai móp vỏ');
    await page.getByRole('button', { name: 'Ghi nhận trả hàng' }).click();
    await expect(page).toHaveURL(/\/phieu-tra\/RET-\d+\?notice=created$/);
    raReturnCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    await page.reload();
    await expect(page.getByRole('link', { name: raShipmentCode, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: raOrderCode, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: raInvoiceCode, exact: true })).toBeVisible();
    await expect(page.getByText('Đã phát hành').first()).toBeVisible();
    await expect(page.getByText('Đã trả').first()).toBeVisible();

    expect((await getSkuDbState('R-A')).balance).toMatchObject({ h: 7, r: 0, q: 0, d: 1, available: 7 });
    const afterRetOrder = await getOrderDbState(raOrderCode);
    expect(afterRetOrder).toMatchObject({
      status: 'RETURNED',
      invoice_id: afterShip.invoice_id,
      invoice_code: raInvoiceCode,
      invoice_status: 'ISSUED',
      voided_at: null,
      return_code: raReturnCode,
    });

    // Mở lại từ phiếu xuất và đơn bán -> thấy phiếu trả, không còn form trả lần 2
    await page.getByRole('link', { name: raShipmentCode, exact: true }).click();
    await expect(page.getByRole('link', { name: raReturnCode, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ghi nhận trả hàng' })).toHaveCount(0);
    await page.getByRole('link', { name: raOrderCode, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${raOrderCode}$`));
    await expect(page.locator('dl').getByRole('link', { name: raReturnCode, exact: true })).toBeVisible();
  });

  await test.step('R2 trên R-A: Quản lý tất toán phần hoàn hỏng -> D=0, H=7, V=7, reload vẫn giữ quyết định', async () => {
    await roleSelect.selectOption('MANAGER');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hàng đợi duyệt hủy hàng hỏng' })).toBeVisible();
    await page.locator('tbody tr').filter({ hasText: raReturnCode }).getByRole('link', { name: 'Xem & duyệt' }).click();
    await expect(page).toHaveURL(new RegExp(`/phieu-tra/${raReturnCode}$`));

    await page.getByLabel('Ghi chú duyệt hủy hàng hoàn hỏng (tùy chọn)').fill('Duyệt hủy R-A');
    await page.getByRole('button', { name: 'Duyệt hủy hàng hoàn hỏng' }).click();
    await expect(page).toHaveURL(new RegExp(`/phieu-tra/${raReturnCode}\\?notice=settled$`));

    await page.reload();
    await expect(page.getByText('Đã duyệt hủy hàng hoàn hỏng').first()).toBeVisible();
    await expect(page.getByText('WRITE_OFF').first()).toBeVisible();
    await expect(page.getByText('-1 chai').first()).toBeVisible();

    const skuFinal = await getSkuDbState('R-A');
    expect(skuFinal.balance).toMatchObject({ h: 7, r: 0, q: 0, d: 0, available: 7 });
    const retDb = await getReturnDbState(raReturnCode);
    expect(retDb.damaged_written_off_by).toBeTruthy();
    expect(retDb.damaged_written_off_at).toBeTruthy();

    await page.goto('/sku/R-A');
    await expect(page.getByRole('link', { name: raReturnCode, exact: true }).first()).toBeVisible();
  });

  await test.step('Ca nhận một phần (R-PART) và 2 phiếu trả cùng SKU (R-MULTI) qua Edge', async () => {
    const partOrder = await createConfirmAndDeliver(page, roleSelect, 'R-PART', '5');
    const partOrderDb = await getOrderDbState(partOrder);
    await page.getByRole('link', { name: partOrderDb.shipment_code, exact: true }).first().click();
    await page.getByLabel('Hàng tốt nhập lại (R-PART)').fill('2');
    await page.getByLabel('Hàng hoàn hỏng (R-PART)').fill('1');
    await page.getByRole('button', { name: 'Ghi nhận trả hàng' }).click();
    await expect(page).toHaveURL(/\/phieu-tra\/RET-\d+\?notice=created$/);
    expect((await getSkuDbState('R-PART')).balance).toMatchObject({ h: 5, d: 1, q: 0, r: 0, available: 5 });

    // Hai phiếu trả cùng SKU R-MULTI: phiếu 1 hỏng 2, phiếu 2 hỏng 3 -> D=5; duyệt hủy phiếu 1 -> D còn đúng 3
    const rmOrd1 = await createConfirmAndDeliver(page, roleSelect, 'R-MULTI', '3');
    const rmShp1 = (await getOrderDbState(rmOrd1)).shipment_code;
    await page.getByRole('link', { name: rmShp1, exact: true }).first().click();
    await page.getByLabel('Hàng hoàn hỏng (R-MULTI)').fill('2');
    await page.getByRole('button', { name: 'Ghi nhận trả hàng' }).click();
    await expect(page).toHaveURL(/\/phieu-tra\/RET-\d+\?notice=created$/);
    const retMulti1 = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    const rmOrd2 = await createConfirmAndDeliver(page, roleSelect, 'R-MULTI', '4');
    const rmShp2 = (await getOrderDbState(rmOrd2)).shipment_code;
    await page.getByRole('link', { name: rmShp2, exact: true }).first().click();
    await page.getByLabel('Hàng tốt nhập lại (R-MULTI)').fill('1');
    await page.getByLabel('Hàng hoàn hỏng (R-MULTI)').fill('3');
    await page.getByRole('button', { name: 'Ghi nhận trả hàng' }).click();
    await expect(page).toHaveURL(/\/phieu-tra\/RET-\d+\?notice=created$/);
    const retMulti2 = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    expect((await getSkuDbState('R-MULTI')).balance).toMatchObject({ h: 4, d: 5, q: 0, r: 0, available: 4 });

    await roleSelect.selectOption('MANAGER');
    await page.goto(`/phieu-tra/${retMulti1}`);
    await page.getByRole('button', { name: 'Duyệt hủy hàng hoàn hỏng' }).click();
    await expect(page).toHaveURL(new RegExp(`/phieu-tra/${retMulti1}\\?notice=settled$`));
    expect((await getSkuDbState('R-MULTI')).balance).toMatchObject({ h: 4, d: 3, q: 0, r: 0, available: 4 });

    await page.goto(`/phieu-tra/${retMulti2}`);
    await expect(page.getByRole('button', { name: 'Duyệt hủy hàng hoàn hỏng' })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/phieu-tra/${raReturnCode}`);
    await noOverflow(page);
  });

  console.log(JSON.stringify({ test: 'M6 R1-R2', raOrderCode, raInvoiceCode, raShipmentCode, raReturnCode }));
  expect(errors).toEqual([]);
});

test('M6 X3 liên tục (X-HONG) & đa đơn (X-ALLOC) + kiểm tra màn hình hẹp 390x844', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  let xOrderCode = '';
  let xInvoiceCode = '';
  let xLineId = '';
  let xDamageCode = '';
  let xPoCode = '';
  let xReceiptCode = '';
  let xShipmentCode = '';
  let balAfterPacking: Record<string, unknown> | null = null;
  let balAfterQuarantine: Record<string, unknown> | null = null;
  let balAfterWriteOff: Record<string, unknown> | null = null;
  let balAfterReceive: Record<string, unknown> | null = null;
  let balAfterReplenish: Record<string, unknown> | null = null;
  let balAfterDispatch: Record<string, unknown> | null = null;

  await test.step('X-HONG: đặt 8 -> Packing (R=8, V=2) -> cách ly 5 (H=10, Q=5, R=5, V=0) -> chặn bàn giao', async () => {
    await roleSelect.selectOption('SALES');
    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    const unit = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    await unit.selectOption((await unit.locator('option', { hasText: /^X-HONG · .* — Chai/ }).getAttribute('value'))!);
    await page.getByLabel('Số lượng (dòng 1)').fill('8');
    await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
    await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
    xOrderCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    const ordDb = await getOrderDbState(xOrderCode);
    xInvoiceCode = ordDb.invoice_code;
    xLineId = ordDb.line_holds[0].lineId;

    await roleSelect.selectOption('WAREHOUSE');
    await page.reload();
    await page.getByRole('button', { name: 'Chuyển sang Đang soạn (Packing)' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${xOrderCode}\\?notice=packing$`));
    balAfterPacking = (await getSkuDbState('X-HONG')).balance;
    expect(balAfterPacking).toMatchObject({ h: 10, r: 8, q: 0, d: 0, available: 2 });

    // Mở Báo hỏng & cách ly 5 chai
    await page.getByRole('link', { name: 'Hàng hỏng & trả' }).click();
    await page.getByRole('link', { name: 'Báo hỏng & cách ly', exact: true }).click();
    const skuSelect = page.getByLabel('SKU phát hiện hỏng trong kho');
    await skuSelect.selectOption((await skuSelect.locator('option', { hasText: /^X-HONG · / }).getAttribute('value'))!);
    await page.getByLabel(/Số lượng hỏng/).fill('5');
    await page.getByLabel('Lý do hỏng / cách ly').fill('Vỡ thùng kiểm kho X-HONG');
    await page.getByRole('button', { name: 'Ghi nhận cách ly hàng hỏng' }).click();
    await expect(page).toHaveURL(/\/hang-hong\/DMG-\d+\?notice=created$/);
    xDamageCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    await expect(page.getByRole('link', { name: xOrderCode, exact: true }).first()).toBeVisible();
    await expect(page.getByText(xLineId).first()).toBeVisible();
    await expect(page.getByText('Thiếu 3 chai').first()).toBeVisible();
    balAfterQuarantine = (await getSkuDbState('X-HONG')).balance;
    expect(balAfterQuarantine).toMatchObject({ h: 10, r: 5, q: 5, d: 0, available: 0 });

    // Mở đơn bán X-HONG, thấy lý do chặn, thử bàn giao phải bị chặn
    await page.getByRole('link', { name: xOrderCode, exact: true }).first().click();
    await expect(page.getByRole('alert').filter({ hasText: 'Đơn đang thiếu giữ' })).toContainText(xDamageCode);
    await page.getByRole('button', { name: 'Bàn giao vận chuyển' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Không thể bàn giao' }))
      .toContainText('chưa đủ lượng giữ để bàn giao');
    expect((await getOrderDbState(xOrderCode)).shipment_code).toBeNull();
  });

  await test.step('Quản lý duyệt hủy 5 -> Kho theo link SO bấm Đề nghị mua bù -> nhận GR -> quay lại đúng SO giữ bù -> bàn giao đủ 8', async () => {
    await roleSelect.selectOption('MANAGER');
    await page.goto('/');
    await page.locator('tbody tr').filter({ hasText: xDamageCode }).getByRole('link', { name: 'Xem & duyệt' }).click();
    await page.getByLabel('Ghi chú duyệt hủy (tùy chọn)').fill('Duyệt hủy X-HONG');
    await page.getByRole('button', { name: 'Duyệt hủy hàng hỏng' }).click();
    await expect(page).toHaveURL(new RegExp(`/hang-hong/${xDamageCode}\\?notice=written-off$`));
    await page.reload();
    await expect(page.getByText('Đã duyệt hủy').first()).toBeVisible();

    balAfterWriteOff = (await getSkuDbState('X-HONG')).balance;
    expect(balAfterWriteOff).toMatchObject({ h: 5, r: 5, q: 0, d: 0, available: 0 });
    const dmgDb = await getDamageDbState(xDamageCode);
    expect(dmgDb.status).toBe('WRITTEN_OFF');

    // Kho theo link chứng từ về đúng SO thiếu giữ rồi bấm "Đề nghị mua bù X-HONG"
    await roleSelect.selectOption('WAREHOUSE');
    await page.reload();
    await page.getByRole('link', { name: xOrderCode, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${xOrderCode}$`));
    await page.getByRole('link', { name: 'Đề nghị mua bù X-HONG', exact: true }).click();
    await expect(page).toHaveURL(url =>
      url.pathname === '/don-mua/tao'
      && url.searchParams.get('sku') === 'X-HONG'
      && url.searchParams.get('order') === xOrderCode
      && url.searchParams.get('reason') === 'reservation-shortage'
      && url.searchParams.get('line') === xLineId,
    );

    const poLine1Select = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    const poLine1Value = await poLine1Select.inputValue();
    await expect(poLine1Select.locator(`option[value="${poLine1Value}"]`)).toContainText('X-HONG');

    const reasonInput = page.getByLabel('Lý do mua hàng');
    await expect(reasonInput).toHaveValue(new RegExp(xOrderCode));
    await expect(reasonInput).toHaveValue(/X-HONG thiếu giữ 3 chai/);
    expect(await reasonInput.inputValue()).not.toMatch(/draft|đơn nháp/i);

    const contextBanner = page.locator('.banner', { hasText: xOrderCode }).first();
    await expect(contextBanner).toContainText('thiếu giữ 3 chai');
    expect(await contextBanner.innerText()).not.toMatch(/draft|đơn nháp/i);

    await page.getByLabel('Số lượng đặt (dòng 1)').fill('3');
    await page.getByRole('button', { name: 'Lưu và trình duyệt' }).click();
    await expect(page).toHaveURL(/\/don-mua\/PO-\d+\?notice=submitted$/);
    xPoCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    // Manager thấy đúng lý do thiếu giữ trên hàng đợi và trang chi tiết PO trước khi duyệt
    await roleSelect.selectOption('MANAGER');
    await page.goto('/');
    const poQueueRow = page.locator('tbody tr').filter({ hasText: xPoCode });
    await expect(poQueueRow).toContainText(xOrderCode);
    await expect(poQueueRow).toContainText('thiếu giữ 3 chai');
    await poQueueRow.getByRole('link', { name: 'Xem & duyệt' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${xPoCode}$`));
    await expect(page.getByText(new RegExp(`${xOrderCode}.*X-HONG thiếu giữ 3 chai`)).first()).toBeVisible();
    const savedPo = await getPoDbReason(xPoCode);
    expect(savedPo.reason).toContain(xOrderCode);
    expect(savedPo.reason).toContain('X-HONG thiếu giữ 3 chai');

    await page.getByRole('button', { name: 'Duyệt PO' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${xPoCode}\\?notice=approved$`));

    await roleSelect.selectOption('WAREHOUSE');
    await page.reload();
    await page.getByRole('button', { name: 'Xác nhận đã gửi NCC' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${xPoCode}\\?notice=sent$`));
    await page.getByLabel('Số thực nhận (X-HONG)').fill('3');
    await page.getByRole('button', { name: 'Ghi nhận phiếu nhập' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-mua/${xPoCode}\\?notice=received&receipt=GR-\\d+$`));
    xReceiptCode = new URL(page.url()).searchParams.get('receipt')!;

    balAfterReceive = (await getSkuDbState('X-HONG')).balance;
    expect(balAfterReceive).toMatchObject({ h: 8, r: 5, q: 0, d: 0, available: 3 });

    // Từ kết quả nhận trên PO, click đúng mã GR vừa sinh -> tìm dòng theo mã SO -> mở đúng SO
    await page.getByRole('link', { name: xReceiptCode, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/phieu-nhap/${xReceiptCode}$`));

    const blockedPanel = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Đơn đang thiếu giữ có SKU vừa nhận' }),
    });
    await expect(blockedPanel).toBeVisible();
    const targetOrderRow = blockedPanel.locator('tbody tr').filter({ hasText: xOrderCode });
    await expect(targetOrderRow).toContainText('X-HONG');
    await expect(targetOrderRow).toContainText('Thiếu 3 chai');
    await expect(targetOrderRow).toContainText('3 chai');
    await targetOrderRow.getByRole('link', { name: 'Mở đơn để giữ bù' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${xOrderCode}$`));

    // Mở link từ GR không tự tăng R; đơn vẫn thiếu giữ cho tới khi Kho bấm giữ bù
    await expect(page.getByRole('alert').filter({ hasText: 'Đơn đang thiếu giữ' })).toBeVisible();
    expect((await getSkuDbState('X-HONG')).balance).toMatchObject({ h: 8, r: 5, q: 0, d: 0, available: 3 });

    await page.getByRole('button', { name: 'Giữ bù tồn cho đơn' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${xOrderCode}\\?notice=replenished$`));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Giữ bù tồn cho đơn' })).toHaveCount(0);

    balAfterReplenish = (await getSkuDbState('X-HONG')).balance;
    expect(balAfterReplenish).toMatchObject({ h: 8, r: 8, q: 0, d: 0, available: 0 });
    expect((await getOrderDbState(xOrderCode)).invoice_code).toBe(xInvoiceCode);

    await page.getByRole('button', { name: 'Bàn giao vận chuyển' }).click();
    await expect(page).toHaveURL(new RegExp(`/don-ban/${xOrderCode}\\?notice=dispatched$`));
    const shipped = await getOrderDbState(xOrderCode);
    xShipmentCode = shipped.shipment_code;
    expect(shipped).toMatchObject({ status: 'SHIPPED', invoice_code: xInvoiceCode, invoice_status: 'ISSUED',
      line_holds: [{ lineId: xLineId, baseQty: 8, reservedQty: 0 }] });
    balAfterDispatch = (await getSkuDbState('X-HONG')).balance;
    expect(balAfterDispatch).toMatchObject({ h: 0, r: 0, q: 0, d: 0, available: 0 });
    await expectHistoricalRelease(page, xDamageCode, xOrderCode, xLineId, 'Đã xuất', 'Đơn đã bàn giao');
  });

  await test.step('Kiểm tra tràn ngang 390x844 trên toàn bộ màn hình M6', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const url of [
      '/',
      '/hang-hong',
      '/hang-hong/tao',
      `/hang-hong/${xDamageCode}`,
      '/phieu-tra',
      `/don-mua/${xPoCode}`,
      `/phieu-nhap/${xReceiptCode}`,
      `/don-ban/${xOrderCode}`,
      `/phieu-xuat/${xShipmentCode}`,
      '/sku/X-HONG',
    ]) {
      await page.goto(url);
      await noOverflow(page);
    }
  });

  console.log(JSON.stringify({
    test: 'M6 X-HONG',
    xOrderCode,
    xLineId,
    xInvoiceCode,
    xDamageCode,
    xPoCode,
    xReceiptCode,
    xShipmentCode,
    balances: {
      afterPacking: balAfterPacking,
      afterQuarantine: balAfterQuarantine,
      afterWriteOff: balAfterWriteOff,
      afterReceive: balAfterReceive,
      afterReplenish: balAfterReplenish,
      afterDispatch: balAfterDispatch,
    },
  }));
  expect(errors).toEqual([]);
});

test('M6 X3 đa đơn (X-ALLOC): bảo toàn đơn sớm, nhả đơn muộn, cách ly không chạm giữ, hủy đơn thiếu giữ', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  await roleSelect.selectOption('SALES');
  await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
  const unit1 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await unit1.selectOption((await unit1.locator('option', { hasText: /^X-ALLOC · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng (dòng 1)').fill('4');
  await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
  await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
  const earlyCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

  await page.goto('/don-ban/tao');
  const unit2 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await unit2.selectOption((await unit2.locator('option', { hasText: /^X-ALLOC · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng (dòng 1)').fill('4');
  await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
  await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
  const lateCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  const lateInvoice = (await getOrderDbState(lateCode)).invoice_code;

  // Cách ly 1 chai (V=2 >= 1 -> không nhả giữ)
  await roleSelect.selectOption('WAREHOUSE');
  await page.goto('/hang-hong/tao?sku=X-ALLOC');
  await page.getByLabel(/Số lượng hỏng/).fill('1');
  await page.getByLabel('Lý do hỏng / cách ly').fill('Hỏng nhẹ không ảnh hưởng giữ');
  await page.getByRole('button', { name: 'Ghi nhận cách ly hàng hỏng' }).click();
  await expect(page).toHaveURL(/\/hang-hong\/DMG-\d+\?notice=created$/);
  await expect(page.getByText('Không ảnh hưởng phần đã giữ')).toBeVisible();
  expect((await getSkuDbState('X-ALLOC')).balance).toMatchObject({ h: 10, q: 1, r: 8, available: 1 });

  // Cách ly thêm 4 chai (Q=5 -> cần nhả 3 từ đơn muộn, đơn sớm giữ nguyên 4)
  await page.goto('/hang-hong/tao?sku=X-ALLOC');
  await page.getByLabel(/Số lượng hỏng/).fill('4');
  await page.getByLabel('Lý do hỏng / cách ly').fill('Hỏng 4 chai cần nhả đơn muộn');
  await page.getByRole('button', { name: 'Ghi nhận cách ly hàng hỏng' }).click();
  await expect(page).toHaveURL(/\/hang-hong\/DMG-\d+\?notice=created$/);
  await expect(page.getByRole('link', { name: lateCode, exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: earlyCode, exact: true })).toHaveCount(0);
  const damageCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

  expect((await getSkuDbState('X-ALLOC')).balance).toMatchObject({ h: 10, q: 5, r: 5, available: 0 });
  expect((await getOrderDbState(earlyCode)).line_holds[0].reservedQty).toBe(4);
  expect((await getOrderDbState(lateCode)).line_holds[0].reservedQty).toBe(1);

  // Sales hủy đơn muộn đang giữ 1/4 -> chỉ nhả 1 và Void invoice
  await roleSelect.selectOption('SALES');
  await page.goto(`/don-ban/${lateCode}`);
  await expect(page.getByText('Thiếu 3 chai').first()).toBeVisible();
  await page.getByRole('button', { name: 'Hủy đơn hàng' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${lateCode}\\?notice=cancelled$`));
  const cancelled = await getOrderDbState(lateCode);
  expect(cancelled).toMatchObject({ status: 'CANCELLED', invoice_code: lateInvoice, invoice_status: 'VOID' });
  expect((await getSkuDbState('X-ALLOC')).balance).toMatchObject({ h: 10, q: 5, r: 4, available: 1 });
  await expectHistoricalRelease(page, damageCode, lateCode, cancelled.line_holds[0].lineId, 'Đã hủy', 'Đơn đã hủy trước xuất');

  console.log(JSON.stringify({ test: 'M6 X-ALLOC', earlyCode, lateCode, lateInvoice, damageCode }));
  expect(errors).toEqual([]);
});

test('M6-02: cả hai màn hình Manager giữ chứng từ chờ ngoài 100 dòng lịch sử', async ({ page }) => {
  test.setTimeout(60000);
  const target = testDbTarget();
  const pool = new pg.Pool({ connectionString: target.connectionString, onConnect: client => verifyTestDb(client, target) });
  try {
    const { rows: [fixture] } = await pool.query<{ product_id: string; unit_id: string; supplier_id: string; customer_id: string }>(`
      SELECT p.id AS product_id, pu.id AS unit_id,
        (SELECT id FROM suppliers ORDER BY id LIMIT 1) AS supplier_id,
        (SELECT id FROM customers ORDER BY id LIMIT 1) AS customer_id
      FROM products p JOIN product_units pu ON p.id = pu.product_id
      WHERE p.sku = 'R-RACE' AND pu.base_qty_per_unit = 1`);
    const { product_id: productId, unit_id: unitId, supplier_id: supplierId, customer_id: customerId } = fixture;
    const po = await createPurchaseOrder(pool, 'WAREHOUSE', { supplierId, items: [{ productUnitId: unitId, inputQty: 100 }] });
    await submitPurchaseOrder(pool, 'WAREHOUSE', po.poId);
    await approvePurchaseOrder(pool, 'MANAGER', po.poId);
    await sendPurchaseOrder(pool, 'WAREHOUSE', po.poId);
    const { rows: [poLine] } = await pool.query('SELECT id FROM purchase_order_items WHERE purchase_order_id = $1', [po.poId]);
    await receiveGoodsReceipt(pool, 'WAREHOUSE', po.poId, { items: [{ poItemId: poLine.id, receivedUnitId: unitId, inputQty: 100 }] });

    const damage = (reason: string) => createDamageRecord(pool, 'WAREHOUSE', { productId, qtyBase: 1, reason });
    async function receiveReturn(damaged: boolean) {
      const order = await createDraftOrder(pool, 'SALES', { channel: 'WHOLESALE', customerId,
        shipToAddress: 'M6-02', billToAddress: 'M6-02', items: [{ productUnitId: unitId, inputQty: 1 }] });
      expect((await confirmSalesOrder(pool, 'SALES', order.orderId)).ok).toBe(true);
      await startPackingOrder(pool, 'WAREHOUSE', order.orderId);
      const shipment = await dispatchSalesOrder(pool, 'WAREHOUSE', order.orderId, { carrierMethod: 'Xe tải' });
      const { rows: [line] } = await pool.query(`
        SELECT si.id, si.shipment_id FROM shipment_items si JOIN shipments s ON s.id = si.shipment_id
        WHERE s.shipment_code = $1`, [shipment.shipmentCode]);
      return createSalesReturn(pool, 'WAREHOUSE', line.shipment_id, {
        items: [{ shipmentItemId: line.id, sellableBaseQty: damaged ? 0 : 1, damagedBaseQty: damaged ? 1 : 0 }],
      });
    }
    const pendingDamage = await damage('Chờ duyệt');
    const pendingReturn = await receiveReturn(true);
    for (let i = 0; i < 100; i++) {
      const newerDamage = await damage('Hồ sơ mới hơn đã xử lý');
      await writeOffDamageRecord(pool, 'MANAGER', newerDamage.damageId);
      await receiveReturn(false);
    }
    const { rows: [outsideHistory] } = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM damage_records WHERE created_at > (SELECT created_at FROM damage_records WHERE id = $1)) AS damage,
        (SELECT count(*)::int FROM sales_returns WHERE created_at > (SELECT created_at FROM sales_returns WHERE id = $2)) AS returns
    `, [pendingDamage.damageId, pendingReturn.returnId]);
    expect(outsideHistory).toEqual({ damage: 100, returns: 100 });

    const { rows } = await pool.query<{ code: string }>(`
      SELECT damage_code AS code FROM damage_records WHERE status = 'QUARANTINED'
      UNION ALL
      SELECT r.return_code FROM sales_returns r
      WHERE r.damaged_written_off_at IS NULL AND EXISTS (
        SELECT 1 FROM sales_return_items i WHERE i.sales_return_id = r.id AND i.damaged_base_qty > 0
      ) ORDER BY code`);
    const expectedCodes = rows.map(r => r.code);
    expect(expectedCodes).toEqual(expect.arrayContaining([pendingDamage.damageCode, pendingReturn.returnCode]));
    for (const url of ['/', '/hang-hong']) {
      await page.goto(url);
      await page.reload();
      const queue = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Hàng đợi duyệt hủy hàng hỏng' }) });
      expect((await queue.locator('tbody th a').allTextContents()).map(code => code.trim()).sort()).toEqual(expectedCodes);
      for (const [code, path, button] of [
        [pendingDamage.damageCode, '/hang-hong/', 'Duyệt hủy hàng hỏng'],
        [pendingReturn.returnCode, '/phieu-tra/', 'Duyệt hủy hàng hoàn hỏng'],
      ]) {
        await queue.getByRole('link', { name: code, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${path}${code}$`));
        await expect(page.getByRole('heading', { name: code, exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
        await page.goto(url);
      }
    }
    console.log(JSON.stringify({ test: 'M6-02', pendingDamage: pendingDamage.damageCode, pendingReturn: pendingReturn.returnCode, expectedCodes, outsideHistory }));
  } finally {
    await pool.end();
  }
});

test('M6 X3 ranh giới điều hướng: 2 SO cùng SKU, SKU chưa nhận trên PO, link cũ, vai trò và hồi quy Draft S4-S5', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/');
  const roleSelect = page.getByLabel('Vai trò demo');

  async function createOrderViaUi(sku: string, qtyStr: string, expectShortage = false) {
    await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Đơn bán', exact: true }).click();
    await page.getByRole('link', { name: 'Tạo đơn bán' }).click();
    const unit = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    await unit.selectOption((await unit.locator('option', { hasText: new RegExp(`^${sku} · .* — Chai`) }).getAttribute('value'))!);
    await page.getByLabel('Số lượng (dòng 1)').fill(qtyStr);
    await page.getByRole('button', { name: 'Lưu và xác nhận' }).click();
    if (expectShortage) {
      await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?shortage=1$/);
    } else {
      await expect(page).toHaveURL(/\/don-ban\/SO-\d+\?notice=confirmed$/);
    }
    return (await page.getByRole('heading', { level: 1 }).innerText()).trim();
  }

  // 1. Dùng X-M6-RACE (H=10, ngưỡng=3) và C-A (H=6, ngưỡng=3)
  await roleSelect.selectOption('SALES');
  const so1 = await createOrderViaUi('X-M6-RACE', '4');
  const so2 = await createOrderViaUi('X-M6-RACE', '4');
  const soDraft = await createOrderViaUi('X-M6-RACE', '5', true); // cần 5, khả dụng 2 -> Draft thiếu 3
  const soCa = await createOrderViaUi('C-A', '5');
  const so1LineId = (await getOrderDbState(so1)).line_holds[0].lineId as string;
  const so2LineId = (await getOrderDbState(so2)).line_holds[0].lineId as string;
  const soCaLineId = (await getOrderDbState(soCa)).line_holds[0].lineId as string;

  // 2. Kho cách ly 8 chai X-M6-RACE (H-Q=2 < ngưỡng 3; R=2: so1 giữ 2 thiếu 2, so2 giữ 0 thiếu 4) & 3 chai C-A (soCa giữ 3 thiếu 2)
  await roleSelect.selectOption('WAREHOUSE');
  await page.goto('/hang-hong/tao?sku=X-M6-RACE');
  await page.getByLabel(/Số lượng hỏng/).fill('8');
  await page.getByLabel('Lý do hỏng / cách ly').fill('Hỏng X-M6-RACE ranh giới X3');
  await page.getByRole('button', { name: 'Ghi nhận cách ly hàng hỏng' }).click();
  await expect(page).toHaveURL(/\/hang-hong\/DMG-\d+\?notice=created$/);

  await page.goto('/hang-hong/tao?sku=C-A');
  await page.getByLabel(/Số lượng hỏng/).fill('3');
  await page.getByLabel('Lý do hỏng / cách ly').fill('Hỏng C-A chưa nhận trên GR1');
  await page.getByRole('button', { name: 'Ghi nhận cách ly hàng hỏng' }).click();
  await expect(page).toHaveURL(/\/hang-hong\/DMG-\d+\?notice=created$/);

  // 3. Từ /hang-hong bấm "Mua bù" trên từng SO cùng SKU -> mang đúng mã SO, đúng lượng thiếu, kèm thông tin ngưỡng
  await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Hàng hỏng & trả', exact: true }).click();
  const blockedHub = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Đơn bán đang thiếu giữ — bị chặn bàn giao' }),
  });
  await blockedHub.locator('tbody tr').filter({ hasText: so2 }).getByRole('link', { name: 'Mua bù' }).click();
  await expect(page).toHaveURL(url =>
    url.pathname === '/don-mua/tao'
    && url.searchParams.get('order') === so2
    && url.searchParams.get('reason') === 'reservation-shortage',
  );
  const reasonField = page.getByLabel('Lý do mua hàng');
  await expect(reasonField).toHaveValue(new RegExp(so2));
  await expect(reasonField).toHaveValue(/X-M6-RACE thiếu giữ 4 chai/);
  expect(await reasonField.inputValue()).not.toContain(so1);
  expect(await reasonField.inputValue()).not.toMatch(/draft|đơn nháp/i);
  await expect(page.locator('.banner', { hasText: so2 }).first()).toContainText(/H − Q = 2 < ngưỡng 3 chai/);

  // Kiểm tra tràn ngang 390x844 ngay khi form PO đang hiển thị nguồn hợp lệ
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Hàng hỏng & trả', exact: true }).click();
  await blockedHub.locator('tbody tr').filter({ hasText: so1 }).getByRole('link', { name: 'Mua bù' }).click();
  await expect(page).toHaveURL(url =>
    url.pathname === '/don-mua/tao'
    && url.searchParams.get('order') === so1
    && url.searchParams.get('reason') === 'reservation-shortage',
  );
  await expect(reasonField).toHaveValue(new RegExp(so1));
  await expect(reasonField).toHaveValue(/X-M6-RACE thiếu giữ 2 chai/);
  expect(await reasonField.inputValue()).not.toContain(so2);

  // 3b. Với SO/SKU đúng nhưng line thuộc dòng khác -> không lùi về tổng theo SKU, lý do trống
  await page.goto(`/don-mua/tao?sku=X-M6-RACE&order=${so1}&reason=reservation-shortage&line=${so2LineId}`);
  await expect(page.locator('.banner', { hasText: 'Ngữ cảnh thiếu giữ không còn khớp' })).toBeVisible();
  const wrongLineReason = await reasonField.inputValue();
  expect(wrongLineReason).toBe('');

  // 3c. URL cũ không có mã SO (/don-mua/tao?sku=X-M6-RACE&reason=shortage) trong khi có cả SO thiếu giữ và Draft thiếu cùng SKU -> không tự gán Draft
  await page.goto('/don-mua/tao?sku=X-M6-RACE&reason=shortage');
  await expect(page.locator('.banner', { hasText: 'Đường dẫn cũ không kèm mã đơn bán' })).toBeVisible();
  const legacyUnitSelect = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  const legacyUnitVal = await legacyUnitSelect.inputValue();
  await expect(legacyUnitSelect.locator(`option[value="${legacyUnitVal}"]`)).toContainText('X-M6-RACE');
  const legacyShortageReason = await reasonField.inputValue();
  expect(legacyShortageReason).toBe('');

  // 4. Hồi quy link Draft thiếu hàng có mã SO từ /don-ban vẫn mang lý do Draft
  await page.getByRole('navigation', { name: 'Màn hình làm việc' }).getByRole('link', { name: 'Hàng chờ soạn', exact: true }).click();
  const draftShortageSection = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Đơn nháp đang thiếu hàng' }),
  });
  await draftShortageSection.locator('tbody tr').filter({ hasText: soDraft }).getByRole('link', { name: 'Đề nghị mua bù' }).click();
  await expect(reasonField).toHaveValue(new RegExp(`Bù đơn nháp thiếu ${soDraft}`));
  expect(await reasonField.inputValue()).not.toContain('thiếu giữ');

  // 5. Tạo PO 2 SKU (X-M6-RACE = 11, C-A = 2), duyệt -> gửi -> GR1 chỉ nhận X-M6-RACE = 11 (C-A = 0)
  const poU1 = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
  await poU1.selectOption((await poU1.locator('option', { hasText: /^X-M6-RACE · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng đặt (dòng 1)').fill('11');
  await page.getByRole('button', { name: 'Thêm dòng SKU' }).click();
  const poU2 = page.getByLabel('Sản phẩm & quy cách (dòng 2)');
  await poU2.selectOption((await poU2.locator('option', { hasText: /^C-A · .* — Chai/ }).getAttribute('value'))!);
  await page.getByLabel('Số lượng đặt (dòng 2)').fill('2');
  await page.getByRole('button', { name: 'Lưu và trình duyệt' }).click();
  await expect(page).toHaveURL(/\/don-mua\/PO-\d+\?notice=submitted$/);
  const poCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

  await roleSelect.selectOption('MANAGER');
  await page.reload();
  await page.getByRole('button', { name: 'Duyệt PO' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=approved$`));

  await roleSelect.selectOption('WAREHOUSE');
  await page.reload();
  await page.getByRole('button', { name: 'Xác nhận đã gửi NCC' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=sent$`));

  await page.getByLabel('Số thực nhận (X-M6-RACE)').fill('11');
  await page.getByRole('button', { name: 'Ghi nhận phiếu nhập' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-mua/${poCode}\\?notice=received&receipt=GR-\\d+$`));
  const gr1Code = new URL(page.url()).searchParams.get('receipt')!;

  // 6. Trên GR1: Kho thấy cả so1 & so2 (không thấy soCa vì C-A chưa nhận), kiểm đúng ô V của từng dòng đều là 11 chai, và kiểm 390x844 khi còn cả hai SO
  await page.getByRole('link', { name: gr1Code, exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/phieu-nhap/${gr1Code}$`));

  const grBlockedPanel = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Đơn đang thiếu giữ có SKU vừa nhận' }),
  });
  await expect(grBlockedPanel).toBeVisible();
  await expect(grBlockedPanel.locator('tbody tr').filter({ hasText: so1 })).toContainText('Thiếu 2 chai');
  await expect(grBlockedPanel.locator('tbody tr').filter({ hasText: so2 })).toContainText('Thiếu 4 chai');
  const grSo1V = (await grBlockedPanel.locator('tbody tr').filter({ hasText: so1 }).locator('td[data-label="Khả dụng SKU (V)"]').innerText()).trim();
  const grSo2V = (await grBlockedPanel.locator('tbody tr').filter({ hasText: so2 }).locator('td[data-label="Khả dụng SKU (V)"]').innerText()).trim();
  expect(grSo1V).toBe('11 chai');
  expect(grSo2V).toBe('11 chai');
  await expect(grBlockedPanel.locator('tbody tr').filter({ hasText: soCa })).toHaveCount(0);
  expect(await grBlockedPanel.innerText()).not.toContain('22 chai');

  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  const grDraftPanel = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Đơn bán nháp liên quan có thể xác nhận lại' }),
  });
  await expect(grDraftPanel.locator('tbody tr').filter({ hasText: soDraft })).toBeVisible();

  // 7. Đổi sang Sales trên GR1: không thấy nhóm Kho; vẫn mở lại soDraft và xác nhận thành công (S4-S5)
  await roleSelect.selectOption('SALES');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Đơn đang thiếu giữ có SKU vừa nhận' })).toHaveCount(0);
  await expect(grDraftPanel.locator('tbody tr').filter({ hasText: soDraft })).toBeVisible();
  await grDraftPanel.locator('tbody tr').filter({ hasText: soDraft }).getByRole('link', { name: 'Mở đơn' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${soDraft}$`));
  await page.getByRole('button', { name: 'Xác nhận đơn' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${soDraft}\\?notice=confirmed$`));

  // 8. Quay lại Kho trên GR1 -> mở đúng so2 (không phải so1) -> giữ bù so2 -> reload GR1 không còn so2, vẫn còn so1
  await roleSelect.selectOption('WAREHOUSE');
  await page.goto(`/phieu-nhap/${gr1Code}`);
  await grBlockedPanel.locator('tbody tr').filter({ hasText: so2 }).getByRole('link', { name: 'Mở đơn để giữ bù' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${so2}$`));
  await page.getByRole('button', { name: 'Giữ bù tồn cho đơn' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${so2}\\?notice=replenished$`));

  await page.goto(`/phieu-nhap/${gr1Code}`);
  await expect(grBlockedPanel.locator('tbody tr').filter({ hasText: so2 })).toHaveCount(0);
  await expect(grBlockedPanel.locator('tbody tr').filter({ hasText: so1 })).toBeVisible();

  // Link cũ (so2 đã giữ đủ) và link sai SKU -> báo không còn khớp ngữ cảnh, không gán Draft, vẫn cho lập thủ công
  await page.goto(`/don-mua/tao?sku=X-M6-RACE&order=${so2}&reason=reservation-shortage`);
  await expect(page.locator('.banner', { hasText: 'Ngữ cảnh thiếu giữ không còn khớp' })).toBeVisible();
  await expect(reasonField).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Lưu và trình duyệt' })).toBeEnabled();

  await page.goto(`/don-mua/tao?sku=C-A&order=${so1}&reason=reservation-shortage`);
  await expect(page.locator('.banner', { hasText: 'Ngữ cảnh thiếu giữ không còn khớp' })).toBeVisible();
  await expect(reasonField).toHaveValue('');

  // Giữ bù nốt so1 -> quay lại GR1 không còn nhóm thiếu giữ nào
  await page.goto(`/phieu-nhap/${gr1Code}`);
  await grBlockedPanel.locator('tbody tr').filter({ hasText: so1 }).getByRole('link', { name: 'Mở đơn để giữ bù' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${so1}$`));
  await page.getByRole('button', { name: 'Giữ bù tồn cho đơn' }).click();
  await expect(page).toHaveURL(new RegExp(`/don-ban/${so1}\\?notice=replenished$`));

  await page.goto(`/phieu-nhap/${gr1Code}`);
  await expect(page.getByRole('heading', { name: 'Đơn đang thiếu giữ có SKU vừa nhận' })).toHaveCount(0);

  // 9. SO thiếu giữ C-A nhưng C-A ngừng hoạt động (không còn quy cách mua), S-NUOC vẫn mua được:
  //    cảnh báo rõ, lý do trống, không chọn sẵn S-NUOC, chặn lưu/trình, nhưng Kho vẫn tự chọn S-NUOC để lập PO thủ công
  let inactiveLineValue = '';
  let manualPoCode = '';
  let manualPoSku = '';
  const dbClient = await connectTestDb();
  try {
    const { rows: [{ cnt: poCountBefore }] } = await dbClient.query<{ cnt: number }>('SELECT count(*)::int AS cnt FROM purchase_orders');
    await dbClient.query("UPDATE products SET is_active = false WHERE sku = 'C-A'");

    await page.goto(`/don-ban/${soCa}`);
    await page.getByRole('link', { name: 'Đề nghị mua bù C-A', exact: true }).click();
    await expect(page).toHaveURL(url =>
      url.pathname === '/don-mua/tao'
      && url.searchParams.get('sku') === 'C-A'
      && url.searchParams.get('order') === soCa
      && url.searchParams.get('reason') === 'reservation-shortage'
      && url.searchParams.get('line') === soCaLineId,
    );

    await expect(page.locator('.banner', { hasText: 'SKU C-A không còn quy cách được phép mua' })).toBeVisible();
    await expect(reasonField).toHaveValue('');

    const inactiveLineSelect = page.getByLabel('Sản phẩm & quy cách (dòng 1)');
    inactiveLineValue = await inactiveLineSelect.inputValue();
    expect(inactiveLineValue).toBe('');
    await expect(page.getByText('Chưa chọn sản phẩm hợp lệ')).toBeVisible();

    const caBasisRow = page.locator('tbody tr').filter({ hasText: 'C-A' }).filter({ hasText: soCa });
    await expect(caBasisRow.locator('td[data-label="H − Q"]')).toHaveText('—');
    await expect(caBasisRow.locator('td[data-label="Đang về"]')).toHaveText('—');

    const draftBtn = page.getByRole('button', { name: 'Lưu PO Draft' });
    const submitBtn = page.getByRole('button', { name: 'Lưu và trình duyệt' });
    await expect(draftBtn).toBeDisabled();
    await expect(submitBtn).toBeDisabled();

    const { rows: [{ cnt: poCountUnchanged }] } = await dbClient.query<{ cnt: number }>('SELECT count(*)::int AS cnt FROM purchase_orders');
    expect(poCountUnchanged).toBe(poCountBefore);

    // Kho chủ động chọn S-NUOC để lập PO thủ công
    await inactiveLineSelect.selectOption((await inactiveLineSelect.locator('option', { hasText: /^S-NUOC · .* — Chai/ }).getAttribute('value'))!);
    await reasonField.fill('Đặt bổ sung thủ công S-NUOC');
    await page.getByLabel('Số lượng đặt (dòng 1)').fill('1');
    await expect(draftBtn).toBeEnabled();
    await expect(submitBtn).toBeEnabled();
    await draftBtn.click();
    await expect(page).toHaveURL(/\/don-mua\/PO-\d+\?notice=saved$/);
    manualPoCode = (await page.getByRole('heading', { level: 1 }).innerText()).trim();

    const { rows: [{ cnt: poCountAfter }] } = await dbClient.query<{ cnt: number }>('SELECT count(*)::int AS cnt FROM purchase_orders');
    expect(poCountAfter).toBe(poCountBefore + 1);
    const { rows: [savedLine] } = await dbClient.query<{ sku: string }>(
      `SELECT p.sku
       FROM purchase_orders po
       JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
       JOIN product_units pu ON pu.id = poi.product_unit_id
       JOIN products p ON p.id = pu.product_id
       WHERE po.po_code = $1`,
      [manualPoCode],
    );
    manualPoSku = savedLine.sku;
    expect(manualPoSku).toBe('S-NUOC');
  } finally {
    await dbClient.query("UPDATE products SET is_active = true WHERE sku = 'C-A'");
    await dbClient.end();
  }

  console.log(JSON.stringify({
    test: 'M6 X3 boundary',
    so1,
    so1LineId,
    so2,
    so2LineId,
    soDraft,
    soCa,
    soCaLineId,
    poCode,
    gr1Code,
    grSo1V,
    grSo2V,
    wrongLineReason,
    legacyShortageReason,
    inactiveSku: 'C-A',
    inactiveLineValue,
    manualPoCode,
    manualPoSku,
  }));
  expect(errors).toEqual([]);
});
