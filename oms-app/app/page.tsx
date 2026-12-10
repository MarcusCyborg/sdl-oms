import Form from 'next/form';
import Link from 'next/link';
import { ArrowRight, BarChart3, CircleAlert, CircleCheck, ClipboardList, Download, Plus, Search, Truck } from 'lucide-react';
import { ManagerPeriodFilters } from '@/components/dashboard/manager-period-filters';
import { OverviewKpiStrip, type KpiCardItem } from '@/components/overview-kpi-strip';
import { ChannelMixCard } from '@/components/reports/channel-mix-card';
import { OrdersTrendChart } from '@/components/reports/orders-trend-chart';
import {
  buildDashboardHref,
  buildReportHref,
  type DashboardUrlState,
  type ReportUrlState,
} from '@/components/reports/url';
import { Empty, PageHead, Panel, ProductMark, ReceiptList, Status } from '@/components/ui';
import { findProducts, listReceipts } from '@/lib/data';
import { getDemoPeriodConfig } from '@/lib/demo-reset/state';
import {
  channelLabel,
  currency,
  damageLabels,
  damageUrl,
  dateTime,
  needsReorder,
  orderLabels,
  orderUrl,
  poCreateReservationShortageUrl,
  poCreateUrl,
  poStatusLabel,
  poStatusVariant,
  poUrl,
  qty,
  receiptUrl,
  returnUrl,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import {
  formatVnDateTime,
  resolveGrain,
  resolveReportPeriod,
  type ReportChannelFilter,
} from '@/lib/reporting/period';
import type { ExecutiveReportData } from '@/lib/reporting/queries';
import {
  getExecutiveReportServer,
  getManagerOverviewServer,
  getSalesOverviewServer,
  getWarehouseOverviewServer,
} from '@/lib/reporting/server';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

function strParam(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    mismatch?: string | string[];
    period?: string | string[];
    from?: string | string[];
    to?: string | string[];
    grain?: string | string[];
    channel?: string | string[];
  }>;
}) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const query = strParam(params.q).slice(0, 100);
  const mismatchOnly = role === 'MANAGER' && strParam(params.mismatch) === '1';

  const warehouse = role === 'WAREHOUSE';
  const sales = role === 'SALES';
  const manager = role === 'MANAGER';

  const demoPeriod = manager ? await getDemoPeriodConfig() : null;
  const rawPreset = strParam(params.period);
  const rawParamFrom = strParam(params.from);
  const rawParamTo = strParam(params.to);
  const hasUrlPeriod = Boolean(rawPreset || rawParamFrom || rawParamTo);
  const periodResolution = manager
    ? resolveReportPeriod(
        {
          preset: rawPreset || null,
          from: rawParamFrom || null,
          to: rawParamTo || null,
        },
        undefined,
        demoPeriod,
      )
    : null;
  const period = periodResolution
    ? periodResolution.ok
      ? periodResolution.period
      : periodResolution.fallbackPeriod
    : null;
  const periodError = periodResolution && !periodResolution.ok ? periodResolution.error : null;
  const rawFrom = periodResolution ? (periodResolution.ok ? periodResolution.period.from : periodResolution.rawFrom) : '';
  const rawTo = periodResolution ? (periodResolution.ok ? periodResolution.period.to : periodResolution.rawTo) : '';

  const rawGrain = strParam(params.grain);
  const grain = period
    ? !rawGrain && !hasUrlPeriod && demoPeriod
      ? demoPeriod.grain
      : resolveGrain(rawGrain || null, period.dayCount)
    : 'week';
  const rawChannel = strParam(params.channel);
  const channel: ReportChannelFilter =
    rawChannel === 'WHOLESALE' || rawChannel === 'ECOMMERCE' ? rawChannel : '';

  let executive: ExecutiveReportData | null = null;
  let executiveError: string | null = null;

  const [allProducts, receipts, salesOverview, warehouseOverview, managerOverview] = await Promise.all([
    findProducts(query, mismatchOnly),
    listReceipts(3),
    sales ? getSalesOverviewServer() : Promise.resolve(null),
    warehouse ? getWarehouseOverviewServer() : Promise.resolve(null),
    manager ? getManagerOverviewServer() : Promise.resolve(null),
    manager && period
      ? getExecutiveReportServer({ period, grain, channel })
          .then(res => {
            executive = res;
          })
          .catch(() => {
            executiveError = 'Không thể tải số liệu bán hàng theo kỳ từ PostgreSQL. Vui lòng thử lại.';
          })
      : Promise.resolve(),
  ]);

  const products = mismatchOnly ? allProducts.filter(p => p.mismatch) : allProducts;

  let kpiCards: KpiCardItem[] = [];
  if (sales && salesOverview) {
    const readyInline =
      salesOverview.readyDraftCount > 0 && salesOverview.readyDraftCount <= salesOverview.previewLimit;
    const shortageInline =
      salesOverview.shortageDraftOrderCount > 0 &&
      salesOverview.shortageDrafts.length < salesOverview.previewLimit;
    const blockedInline =
      salesOverview.blockedOrderCount > 0 &&
      salesOverview.blockedOrderRows.length < salesOverview.previewLimit;

    kpiCards = [
      {
        id: 'sales-ready-drafts',
        label: 'Nháp đủ tồn',
        scopeTag: 'Hiện tại',
        value: qty(salesOverview.readyDraftCount),
        unitLabel: 'đơn',
        subtext:
          salesOverview.readyDraftCount > 0
            ? 'Đánh giá từng đơn tại thời điểm xem — mở để xác nhận'
            : 'Chưa có đơn nháp đủ tồn',
        href: readyInline ? '#queue-ready-drafts' : '/don-ban?queue=ready-drafts',
        actionLabel: readyInline ? 'Xem hàng đợi bên dưới' : 'Mở danh sách đã lọc',
        tone: salesOverview.readyDraftCount > 0 ? 'ok' : 'neutral',
      },
      {
        id: 'sales-shortage-drafts',
        label: 'Nháp thiếu hàng',
        scopeTag: 'Hiện tại',
        value: qty(salesOverview.shortageDraftOrderCount),
        unitLabel: 'đơn',
        subtext:
          salesOverview.shortageDraftOrderCount > 0
            ? 'Cần chờ nhập thêm hoặc điều chỉnh số lượng'
            : 'Không có đơn nháp thiếu hàng',
        href: shortageInline ? '#queue-shortage-drafts' : '/don-ban?queue=shortage-drafts',
        actionLabel: shortageInline ? 'Xem SKU đang thiếu' : 'Mở danh sách đã lọc',
        tone: salesOverview.shortageDraftOrderCount > 0 ? 'warn' : 'neutral',
      },
      {
        id: 'sales-blocked-orders',
        label: 'Đã xác nhận thiếu giữ',
        scopeTag: 'Hiện tại',
        value: qty(salesOverview.blockedOrderCount),
        unitLabel: 'đơn',
        subtext:
          salesOverview.blockedOrderCount > 0
            ? 'Phối hợp Kho giữ bù hoặc hủy trước xuất'
            : 'Không có đơn bị thiếu giữ',
        href: blockedInline ? '#queue-blocked-orders' : '/don-ban?queue=blocked',
        actionLabel: blockedInline ? 'Xem đơn bị chặn' : 'Mở danh sách đã lọc',
        tone: salesOverview.blockedOrderCount > 0 ? 'danger' : 'neutral',
      },
      {
        id: 'sales-today-orders',
        label: 'Đơn mới hôm nay',
        scopeTag: 'Hôm nay',
        value: qty(salesOverview.todayOrderTotal),
        unitLabel: 'đơn',
        subtext: `Bán sỉ: ${qty(salesOverview.todayWholesaleCount)} · Đơn sàn: ${qty(salesOverview.todayEcommerceCount)}`,
        href: '/don-ban?queue=today',
        actionLabel: 'Xem đơn lập hôm nay',
        tone: salesOverview.todayOrderTotal > 0 ? 'ok' : 'neutral',
      },
    ];
  } else if (warehouse && warehouseOverview) {
    const blockedInline =
      warehouseOverview.blockedOrderCount > 0 &&
      warehouseOverview.blockedOrderRows.length < warehouseOverview.previewLimit;
    const toPackInline =
      warehouseOverview.toPackCount > 0 && warehouseOverview.toPackCount <= warehouseOverview.previewLimit;
    const readyDispatchInline =
      warehouseOverview.readyDispatchCount > 0 &&
      warehouseOverview.readyDispatchCount <= warehouseOverview.previewLimit;
    const poReceivingInline =
      warehouseOverview.poReceivingCount > 0 &&
      warehouseOverview.poReceivingCount <= warehouseOverview.previewLimit;

    kpiCards = [
      {
        id: 'wh-to-pack',
        label: 'Đơn chờ soạn',
        scopeTag: 'Hiện tại',
        value: qty(warehouseOverview.toPackCount),
        unitLabel: 'đơn',
        subtext:
          warehouseOverview.toPackCount > 0
            ? 'Đã xác nhận và giữ đủ hàng, chờ chuyển Packing'
            : 'Chưa có đơn chờ soạn',
        href: toPackInline ? '#queue-to-pack' : '/don-ban?queue=to-pack',
        actionLabel: toPackInline ? 'Xem đơn chờ soạn' : 'Mở danh sách đã lọc',
        tone: warehouseOverview.toPackCount > 0 ? 'ok' : 'neutral',
      },
      {
        id: 'wh-ready-dispatch',
        label: 'Sẵn sàng bàn giao',
        scopeTag: 'Hiện tại',
        value: qty(warehouseOverview.readyDispatchCount),
        unitLabel: 'đơn',
        subtext:
          warehouseOverview.readyDispatchCount > 0
            ? 'Đang soạn (Packing) đủ giữ, sẵn sàng tạo phiếu xuất'
            : 'Chưa có đơn chờ bàn giao',
        href: readyDispatchInline ? '#queue-ready-dispatch' : '/don-ban?queue=ready-dispatch',
        actionLabel: readyDispatchInline ? 'Xem đơn sẵn sàng xuất' : 'Mở danh sách đã lọc',
        tone: warehouseOverview.readyDispatchCount > 0 ? 'ok' : 'neutral',
      },
      {
        id: 'wh-blocked-orders',
        label: 'Đơn cần giữ bù',
        scopeTag: 'Hiện tại',
        value: qty(warehouseOverview.blockedOrderCount),
        unitLabel: 'đơn',
        subtext:
          warehouseOverview.blockedOrderCount > 0
            ? 'Thiếu giữ do cách ly hàng hỏng — cần giữ bù hoặc mua bù'
            : 'Không có đơn bị thiếu giữ',
        href: blockedInline ? '#queue-blocked-orders' : '/don-ban?queue=blocked',
        actionLabel: blockedInline ? 'Xem đơn cần giữ bù' : 'Mở danh sách đã lọc',
        tone: warehouseOverview.blockedOrderCount > 0 ? 'danger' : 'neutral',
      },
      {
        id: 'wh-po-receiving',
        label: 'PO chờ nhận',
        scopeTag: 'Hiện tại',
        value: qty(warehouseOverview.poReceivingCount),
        unitLabel: 'PO',
        subtext:
          warehouseOverview.poReceivingCount > 0
            ? 'Đã gửi NCC và còn số lượng chưa nhập đủ'
            : 'Không có PO đang chờ nhận',
        href: poReceivingInline ? '#queue-po-receiving' : '/don-mua?queue=receiving',
        actionLabel: poReceivingInline ? 'Xem PO chờ nhận' : 'Mở danh sách đã lọc',
        tone: warehouseOverview.poReceivingCount > 0 ? 'warn' : 'neutral',
      },
    ];
  }

  const dashboardState: DashboardUrlState | null = period
    ? {
        preset: period.preset,
        from: period.from,
        to: period.to,
        grain,
        channel,
        q: query || undefined,
        mismatch: mismatchOnly || undefined,
      }
    : null;

  const warehouseExportParams = new URLSearchParams();
  if (query) warehouseExportParams.set('q', query);
  if (mismatchOnly) warehouseExportParams.set('mismatch', '1');
  const warehouseExportHref = warehouseExportParams.toString()
    ? `/ton-kho/xuat?${warehouseExportParams.toString()}`
    : '/ton-kho/xuat';

  const skuPanelNode = (
    <div id="sku-table" className="anchor-target">
      <Panel
        title={sales ? 'Sản phẩm đang bán' : 'Số dư theo SKU'}
        intro={
          mismatchOnly
            ? 'Đang lọc các SKU có chênh lệch giữa số dư hiện tại và tổng nhật ký kho.'
            : sales
              ? 'Đơn giá và lượng có thể bán theo từng mã.'
              : 'Chọn một SKU để xem bốn loại số dư và nhật ký.'
        }
        action={
          <div className="panel-head-actions">
            <Form action="/" className="search" role="search">
              <label className="sr-only" htmlFor="sku-query">Tìm SKU hoặc tên sản phẩm, thương hiệu</label>
              {manager && dashboardState && (
                <>
                  <input type="hidden" name="period" value={dashboardState.preset} />
                  {dashboardState.preset === 'custom' && (
                    <>
                      <input type="hidden" name="from" value={dashboardState.from} />
                      <input type="hidden" name="to" value={dashboardState.to} />
                    </>
                  )}
                  <input type="hidden" name="grain" value={dashboardState.grain} />
                  {dashboardState.channel && <input type="hidden" name="channel" value={dashboardState.channel} />}
                </>
              )}
              {mismatchOnly && <input type="hidden" name="mismatch" value="1" />}
              <Search size={17} aria-hidden="true" />
              <input key={query} id="sku-query" name="q" defaultValue={query} placeholder="Tìm SKU hoặc tên sản phẩm, thương hiệu" maxLength={100} />
              <button type="submit">Tìm</button>
            </Form>
            {(warehouse || manager) && (
              <a href={warehouseExportHref} download className="btn btn-secondary">
                <Download size={16} aria-hidden="true" />
                Xuất Excel kho (.xlsx)
              </a>
            )}
          </div>
        }
      >
        {products.length ? (
          <>
            <table className="data-table stack-table home-table">
              <thead>
                <tr>
                  <th scope="col">Sản phẩm / SKU</th>
                  <th scope="col">{sales ? 'Đơn giá' : 'Tồn vật lý'}</th>
                  <th scope="col">{warehouse ? 'Đang về' : 'Khả dụng'}</th>
                  <th scope="col">{manager ? 'Đối chiếu sổ' : 'Phiếu nhập gần nhất'}</th>
                  <th scope="col"><span className="sr-only">Chi tiết</span></th>
                </tr>
              </thead>
              <tbody>
                {products.map(product => {
                  const unit = unitLabel(product.base_unit);
                  const secondLabel = sales ? 'Đơn giá' : 'Tồn vật lý';
                  const thirdLabel = warehouse ? 'Đang về' : 'Khả dụng';
                  const lowStock = !sales && needsReorder(product.on_hand, product.quarantine, product.reorder_point);
                  return (
                    <tr key={product.sku}>
                      <th scope="row">
                        <div className="product-cell">
                          <ProductMark sku={product.sku} alt={product.name} size="md" />
                          <div>
                            <Link className="product-link" href={skuUrl(product.sku)}>{product.name}</Link>
                            <div className="code secondary">{product.sku}{product.brand && ` · ${product.brand}`}{!product.is_active && ' · Ngừng bán'}{lowStock ? ' · Cần nhập thêm' : ''}</div>
                          </div>
                        </div>
                      </th>
                      <td data-label={secondLabel}>
                        {sales ? (
                          <>
                            <strong>{product.price === null ? '—' : currency(product.price)}</strong>
                            {product.price !== null && <span className="secondary"> / {unit}</span>}
                          </>
                        ) : (
                          <><strong>{qty(product.on_hand)}</strong> <span className="secondary">{unit}</span></>
                        )}
                      </td>
                      <td data-label={thirdLabel}>
                        <strong className={sales ? 'positive' : ''}>{qty(warehouse ? product.incoming : product.available)}</strong>{' '}
                        <span className="secondary">{unit}</span>
                      </td>
                      <td data-label={manager ? 'Đối chiếu sổ' : 'Phiếu nhập gần nhất'}>
                        {manager ? (
                          <Status variant={product.mismatch ? 'warn' : 'ok'}>
                            {product.mismatch ? 'Có chênh lệch' : 'Khớp sổ'}
                          </Status>
                        ) : product.latest_receipt ? (
                          <Link className="text-link code" href={receiptUrl(product.latest_receipt)}>{product.latest_receipt}</Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="open-cell">
                        <Link href={skuUrl(product.sku)} className="row-link" aria-label={`Xem chi tiết ${product.sku}`}>
                          <span className="mobile-only">Xem chi tiết</span>
                          <ArrowRight size={17} aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="panel-foot">
              <span>{qty(products.length)} SKU</span>
              {(query || mismatchOnly) && (
                <Link
                  href={manager && dashboardState ? buildDashboardHref(dashboardState, { q: undefined, mismatch: undefined }, 'sku-table') : '/'}
                  className="text-link"
                >
                  Xóa bộ lọc
                </Link>
              )}
            </div>
          </>
        ) : (
          <Empty
            kind={query ? 'search' : 'inventory'}
            title={query ? 'Không tìm thấy SKU' : mismatchOnly ? 'Không có SKU lệch sổ' : 'Chưa có SKU'}
            text={
              query
                ? `Không có kết quả cho “${query}”. Thử tìm theo mã SKU hoặc tên sản phẩm.`
                : mismatchOnly
                  ? 'Tất cả SKU đều đang khớp bốn bucket số dư với nhật ký kho.'
                  : 'Sản phẩm sẽ xuất hiện ở đây khi có dữ liệu trong kho.'
            }
          >
            {(query || mismatchOnly) && (
              <Link
                href={manager && dashboardState ? buildDashboardHref(dashboardState, { q: undefined, mismatch: undefined }, 'sku-table') : '/'}
                className="text-link"
              >
                Xóa bộ lọc
              </Link>
            )}
          </Empty>
        )}
      </Panel>
    </div>
  );

  const blockedRows =
    salesOverview?.blockedOrderRows ??
    warehouseOverview?.blockedOrderRows ??
    managerOverview?.blockedOrderRows ??
    [];
  const blockedCount =
    salesOverview?.blockedOrderCount ??
    warehouseOverview?.blockedOrderCount ??
    managerOverview?.blockedOrderCount ??
    0;

  const blockedOrdersPanel = blockedRows.length > 0 && (
    <div id="queue-blocked-orders" className="anchor-target">
      <Panel
        title="Đơn bán bị thiếu giữ — chặn bàn giao"
        intro={
          sales
            ? 'Đơn đã xác nhận/đang soạn bị nhả giữ do cách ly hàng hỏng trong kho; Kho cần giữ bù hoặc Sales có thể hủy trước xuất.'
            : 'Các dòng đơn đã xác nhận/đang soạn bị nhả giữ do cách ly hàng hỏng, cần giữ bù sau khi có hàng tốt.'
        }
        action={
          blockedCount > 0 ? (
            <Link href="/don-ban?queue=blocked" className="text-link view-all">
              Xem danh sách ({qty(blockedCount)} đơn) <ArrowRight size={15} aria-hidden="true" />
            </Link>
          ) : undefined
        }
      >
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Đơn bán</th>
              <th scope="col">SKU</th>
              <th scope="col">Đã giữ / Cần</th>
              <th scope="col">Còn thiếu</th>
              <th scope="col">Khả dụng (V)</th>
              <th scope="col"><span className="sr-only">Mở đơn</span></th>
            </tr>
          </thead>
          <tbody>
            {blockedRows.map(row => (
              <tr key={row.sales_order_item_id}>
                <th scope="row"><Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link></th>
                <td data-label="SKU"><Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link></td>
                <td data-label="Đã giữ / Cần">{qty(row.reserved_qty)} / {qty(row.base_qty)} {unitLabel(row.base_unit)}</td>
                <td data-label="Còn thiếu"><Status variant="warn">Thiếu {qty(row.shortage_qty)} {unitLabel(row.base_unit)}</Status></td>
                <td data-label="Khả dụng (V)"><strong>{qty(row.available_now)} {unitLabel(row.base_unit)}</strong></td>
                <td className="open-cell">
                  <div className="inline-actions">
                    {warehouse && row.available_now < row.shortage_qty && (
                      <Link
                        href={poCreateReservationShortageUrl({
                          orderCode: row.order_code,
                          sku: row.sku,
                          lineId: row.sales_order_item_id,
                        })}
                        className="text-link"
                      >
                        Mua bù
                      </Link>
                    )}
                    <Link href={orderUrl(row.order_code)} className="text-link">Mở đơn</Link>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );

  const reorderAlerts = warehouseOverview?.reorderAlerts ?? managerOverview?.reorderAlerts ?? [];
  const reorderAlertsPanel = (warehouse || manager) && reorderAlerts.length > 0 && (
    <div id="queue-reorder-alerts" className="anchor-target">
      <Panel title="Cảnh báo dưới ngưỡng nhập" intro="Xét theo tồn thực tế có thể dùng trong kho (H − Q < ngưỡng SKU).">
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Sản phẩm / SKU</th>
              <th scope="col">H − Q</th>
              <th scope="col">Ngưỡng</th>
              <th scope="col">Đang về</th>
              <th scope="col">Trạng thái</th>
              {warehouse && <th scope="col"><span className="sr-only">Đề nghị mua</span></th>}
            </tr>
          </thead>
          <tbody>
            {reorderAlerts.map(item => {
              const unit = unitLabel(item.base_unit);
              const net = item.on_hand - item.quarantine;
              return (
                <tr key={item.sku}>
                  <th scope="row">
                    <div className="product-cell product-cell-compact">
                      <ProductMark sku={item.sku} alt={item.name} size="sm" />
                      <div>
                        <Link href={skuUrl(item.sku)} className="text-link code">{item.sku}</Link>
                        <small className="cell-sub">{item.name}</small>
                      </div>
                    </div>
                  </th>
                  <td data-label="H − Q"><strong>{qty(net)} {unit}</strong></td>
                  <td data-label="Ngưỡng">{qty(item.reorder_point)} {unit}</td>
                  <td data-label="Đang về">{qty(item.incoming)} {unit}</td>
                  <td data-label="Trạng thái"><Status variant="warn">Cần đặt thêm</Status></td>
                  {warehouse && (
                    <td className="open-cell">
                      <Link href={`${poCreateUrl}?sku=${encodeURIComponent(item.sku)}&reason=reorder`} className="text-link">
                        Đề nghị mua bù
                      </Link>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </div>
  );

  const salesQueuesNode = sales && salesOverview && (
    <>
      {salesOverview.readyDrafts.length > 0 && (
        <div id="queue-ready-drafts" className="anchor-target">
          <Panel
            title="Đơn nháp đủ tồn — sẵn sàng xác nhận"
            intro="Đánh giá từng đơn tại thời điểm xem (nhiều nháp có thể dùng chung khả dụng); mở đơn để xác nhận và cấp invoice."
            action={
              salesOverview.readyDraftCount > salesOverview.readyDrafts.length ? (
                <Link href="/don-ban?queue=ready-drafts" className="text-link view-all">
                  Xem đầy đủ {qty(salesOverview.readyDraftCount)} đơn <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã đơn</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Kênh</th>
                  <th scope="col">Tổng tiền</th>
                  <th scope="col">Thời điểm lập</th>
                  <th scope="col"><span className="sr-only">Mở để xác nhận</span></th>
                </tr>
              </thead>
              <tbody>
                {salesOverview.readyDrafts.map(order => (
                  <tr key={order.id}>
                    <th scope="row">
                      <Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link>
                      {order.external_order_ref && <small className="cell-sub code">Sàn: {order.external_order_ref}</small>}
                    </th>
                    <td data-label="Khách hàng">{order.customer}</td>
                    <td data-label="Kênh">{channelLabel(order.channel)}</td>
                    <td data-label="Tổng tiền"><strong>{currency(order.total_amount)}</strong></td>
                    <td data-label="Thời điểm lập">{dateTime(order.created_at)}</td>
                    <td className="open-cell"><Link href={orderUrl(order.order_code)} className="text-link">Mở để xác nhận</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {salesOverview.shortageDrafts.length > 0 && (
        <div id="queue-shortage-drafts" className="anchor-target">
          <Panel
            title="Đơn nháp thiếu hàng"
            intro="Các đơn nháp đang thiếu tồn khả dụng theo tổng nhu cầu từng SKU."
            action={
              <Link href="/don-ban?queue=shortage-drafts" className="text-link view-all">
                Xem đầy đủ {qty(salesOverview.shortageDraftOrderCount)} đơn <ArrowRight size={15} aria-hidden="true" />
              </Link>
            }
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã đơn</th>
                  <th scope="col">Khách / Kênh</th>
                  <th scope="col">SKU thiếu</th>
                  <th scope="col">Cần / Khả dụng</th>
                  <th scope="col">Còn thiếu</th>
                  <th scope="col"><span className="sr-only">Mở đơn</span></th>
                </tr>
              </thead>
              <tbody>
                {salesOverview.shortageDrafts.map(row => {
                  const unit = unitLabel(row.base_unit);
                  return (
                    <tr key={`${row.order_code}-${row.sku}`}>
                      <th scope="row">
                        <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                        {row.external_order_ref && <small className="cell-sub code">Sàn: {row.external_order_ref}</small>}
                      </th>
                      <td data-label="Khách / Kênh">{row.customer} · {channelLabel(row.channel)}</td>
                      <td data-label="SKU thiếu"><Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link></td>
                      <td data-label="Cần / Khả dụng">{qty(row.demanded)} / {qty(row.available)} {unit}</td>
                      <td data-label="Còn thiếu"><Status variant="warn">Thiếu {qty(row.shortage)} {unit}</Status></td>
                      <td className="open-cell"><Link href={orderUrl(row.order_code)} className="text-link">Mở đơn</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {blockedOrdersPanel}
    </>
  );

  const warehouseQueuesNode = warehouse && warehouseOverview && (
    <>
      {blockedOrdersPanel}

      {warehouseOverview.toPackOrders.length > 0 && (
        <div id="queue-to-pack" className="anchor-target">
          <Panel
            title="Đơn chờ soạn (đủ giữ)"
            intro="Đơn đã xác nhận giữ đủ hàng, sẵn sàng chuyển sang Đang soạn (Packing)."
            action={
              warehouseOverview.toPackCount > warehouseOverview.toPackOrders.length ? (
                <Link href="/don-ban?queue=to-pack" className="text-link view-all">
                  Xem đầy đủ {qty(warehouseOverview.toPackCount)} đơn <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã đơn</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Kênh</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Số lượng cơ sở</th>
                  <th scope="col"><span className="sr-only">Mở soạn</span></th>
                </tr>
              </thead>
              <tbody>
                {warehouseOverview.toPackOrders.map(order => (
                  <tr key={order.id}>
                    <th scope="row">
                      <Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link>
                      {order.external_order_ref && <small className="cell-sub code">Sàn: {order.external_order_ref}</small>}
                    </th>
                    <td data-label="Khách hàng">{order.customer}</td>
                    <td data-label="Kênh">{channelLabel(order.channel)}</td>
                    <td data-label="Trạng thái"><Status variant="ok">{orderLabels[order.status] ?? order.status}</Status></td>
                    <td data-label="Số lượng cơ sở">{qty(order.total_base_qty)} đv ({order.line_count} dòng)</td>
                    <td className="open-cell"><Link href={orderUrl(order.order_code)} className="text-link">Mở để soạn</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {warehouseOverview.readyDispatchOrders.length > 0 && (
        <div id="queue-ready-dispatch" className="anchor-target">
          <Panel
            title="Đơn đang soạn — sẵn sàng bàn giao"
            intro="Đơn đang ở trạng thái Packing và giữ đủ tồn, sẵn sàng xuất kho bàn giao vận chuyển."
            action={
              warehouseOverview.readyDispatchCount > warehouseOverview.readyDispatchOrders.length ? (
                <Link href="/don-ban?queue=ready-dispatch" className="text-link view-all">
                  Xem đầy đủ {qty(warehouseOverview.readyDispatchCount)} đơn <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã đơn</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Kênh</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Số lượng cơ sở</th>
                  <th scope="col"><span className="sr-only">Bàn giao</span></th>
                </tr>
              </thead>
              <tbody>
                {warehouseOverview.readyDispatchOrders.map(order => (
                  <tr key={order.id}>
                    <th scope="row">
                      <Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link>
                      {order.external_order_ref && <small className="cell-sub code">Sàn: {order.external_order_ref}</small>}
                    </th>
                    <td data-label="Khách hàng">{order.customer}</td>
                    <td data-label="Kênh">{channelLabel(order.channel)}</td>
                    <td data-label="Trạng thái"><Status variant="warn">{orderLabels[order.status] ?? order.status}</Status></td>
                    <td data-label="Số lượng cơ sở">{qty(order.total_base_qty)} đv ({order.line_count} dòng)</td>
                    <td className="open-cell"><Link href={orderUrl(order.order_code)} className="text-link">Mở bàn giao</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {warehouseOverview.receivingPos.length > 0 && (
        <div id="queue-po-receiving" className="anchor-target">
          <Panel
            title="Đơn mua (PO) chờ nhận hàng"
            intro="Các PO đã gửi NCC và còn số lượng chưa nhận; nhập kho không tự giữ bù cho SO."
            action={
              warehouseOverview.poReceivingCount > warehouseOverview.receivingPos.length ? (
                <Link href="/don-mua?queue=receiving" className="text-link view-all">
                  Xem đầy đủ {qty(warehouseOverview.poReceivingCount)} PO <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : undefined
            }
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã PO</th>
                  <th scope="col">Nhà cung cấp</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Đã nhận / Đặt</th>
                  <th scope="col">Còn chờ nhận</th>
                  <th scope="col"><span className="sr-only">Nhận hàng</span></th>
                </tr>
              </thead>
              <tbody>
                {warehouseOverview.receivingPos.map(po => (
                  <tr key={po.id}>
                    <th scope="row">
                      <Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link>
                      {po.reason && <small className="cell-sub">{po.reason}</small>}
                    </th>
                    <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                    <td data-label="Trạng thái">
                      <Status variant={poStatusVariant(po.status, 'approved', po.sent_at)}>
                        {poStatusLabel(po.status, 'approved', po.sent_at)}
                      </Status>
                    </td>
                    <td data-label="Đã nhận / Đặt">{qty(po.received_total)} / {qty(po.ordered_total)}</td>
                    <td data-label="Còn chờ nhận"><strong>{qty(po.undelivered_total)}</strong> ({po.line_count} dòng)</td>
                    <td className="open-cell"><Link href={poUrl(po.po_code)} className="text-link">Ghi nhận nhập</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}

      {reorderAlertsPanel}
    </>
  );

  const managerQueuesNode = manager && managerOverview && reorderAlertsPanel;

  const globalMismatches = managerOverview?.mismatchSkuCount ?? 0;
  const globalTotalSkus = managerOverview?.totalSkuCount ?? products.length;
  const matchIcon = globalMismatches ? <CircleAlert size={22} aria-hidden="true" /> : <CircleCheck size={22} aria-hidden="true" />;
  const searchFocused = Boolean(query || mismatchOnly);

  const execReport = executive as ExecutiveReportData | null;

  const reportUrlState: ReportUrlState | null = period
    ? {
        tab: 'ton-kho',
        preset: period.preset,
        from: period.from,
        to: period.to,
        grain,
        channel,
        flowUnit: execReport?.flowScope.selectedUnit ?? '',
        flowSku: '',
      }
    : null;

  const totalPendingExceptions = managerOverview
    ? managerOverview.pendingDamageCount + managerOverview.pendingReturnWriteOffCount
    : 0;
  const hasManagerActions = Boolean(
    managerOverview &&
      (managerOverview.pendingPoCount > 0 ||
        totalPendingExceptions > 0 ||
        managerOverview.blockedOrderCount > 0 ||
        managerOverview.mismatchSkuCount > 0),
  );

  return (
    <>
      <PageHead
        title={roles[role].title}
        description={
          manager && period
            ? `Kỳ ${period.label} · Giờ Việt Nam (UTC+7). ${roles[role].intro}`
            : roles[role].intro
        }
        tag={
          manager && period ? (
            <Status variant={period.isOpen ? 'warn' : 'ok'}>
              {execReport && period.isOpen
                ? `Tính đến ${formatVnDateTime(execReport.readAt)}`
                : period.isOpen
                  ? 'Kỳ đang mở'
                  : 'Kỳ đã chốt'}
            </Status>
          ) : undefined
        }
        action={
          sales ? (
            <Link href="/don-ban/tao" className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đơn bán</Link>
          ) : warehouse ? (
            <Link href={poCreateUrl} className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đề nghị mua</Link>
          ) : reportUrlState ? (
            <div className="inline-actions">
              <Link href={buildReportHref(reportUrlState, { tab: 'ton-kho' })} className="btn btn-secondary">
                Đối soát tồn kho
              </Link>
              <Link
                href={buildReportHref(reportUrlState, { tab: 'chung-tu', metric: 'so', drillPage: 1 })}
                className="btn btn-primary"
              >
                <BarChart3 size={16} aria-hidden="true" />
                Tra cứu chứng từ
              </Link>
            </div>
          ) : (
            <Link href="/bao-cao" className="btn btn-secondary">
              <BarChart3 size={16} aria-hidden="true" />
              Đối soát tồn kho
            </Link>
          )
        }
      />

      <div className="home-stack">
        {manager && dashboardState && (
          <ManagerPeriodFilters
            state={dashboardState}
            rawFrom={rawFrom}
            rawTo={rawTo}
            periodError={periodError}
            demoPeriod={demoPeriod}
          />
        )}

        {manager && managerOverview && dashboardState && (
          <section className="panel action-strip-panel" aria-labelledby="manager-action-heading">
            <div className="action-strip-head">
              <div className="action-strip-title">
                <h2 id="manager-action-heading">Cần xử lý hiện tại</h2>
                <Status variant="neutral">Hiện tại · không đổi theo kỳ</Status>
              </div>
              <span className="action-strip-note">Bấm từng mục để mở thẳng hàng đợi xử lý</span>
            </div>

            {!hasManagerActions ? (
              <div className="action-strip-empty" role="status">
                <CircleCheck size={16} aria-hidden="true" />
                <span>Không có việc chờ xử lý</span>
              </div>
            ) : (
              <div className="action-strip">
                {managerOverview.pendingPoCount > 0 && (
                  <Link
                    href="/don-mua?queue=pending-approval"
                    className="action-chip tone-warn"
                    data-kpi-id="mgr-pending-po"
                  >
                    <span>PO chờ duyệt</span>
                    <strong>{qty(managerOverview.pendingPoCount)} PO</strong>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                )}
                {totalPendingExceptions > 0 && (
                  <Link
                    href="/hang-hong?queue=pending-exceptions"
                    className="action-chip tone-danger"
                    data-kpi-id="mgr-pending-exceptions"
                  >
                    <span>Hồ sơ chờ duyệt hủy</span>
                    <strong>{qty(totalPendingExceptions)} hồ sơ</strong>
                    <span className="action-chip-meta">
                      Q: {qty(managerOverview.pendingDamageCount)} · D: {qty(managerOverview.pendingReturnWriteOffCount)}
                    </span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                )}
                {managerOverview.blockedOrderCount > 0 && (
                  <Link
                    href="/don-ban?queue=blocked"
                    className="action-chip tone-danger"
                    data-kpi-id="mgr-blocked-orders"
                  >
                    <span>Đơn bị chặn bàn giao</span>
                    <strong>{qty(managerOverview.blockedOrderCount)} đơn</strong>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                )}
                {managerOverview.mismatchSkuCount > 0 && (
                  <Link
                    href={buildDashboardHref(dashboardState, { mismatch: true }, 'sku-table')}
                    className="action-chip tone-danger"
                    data-kpi-id="mgr-mismatch-skus"
                  >
                    <span>SKU lệch sổ</span>
                    <strong>{qty(managerOverview.mismatchSkuCount)} SKU</strong>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}
          </section>
        )}

        {manager && executiveError && (
          <div className="banner banner-error" role="alert">
            <CircleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Lỗi truy vấn kết quả bán hàng theo kỳ</strong>
              <span>{executiveError}</span>
            </div>
          </div>
        )}

        {manager && execReport && reportUrlState && (
          <>
            <section className="panel period-summary-panel" aria-labelledby="period-summary-heading">
              <div className="period-summary-head">
                <div>
                  <h2 id="period-summary-heading">Kết quả trong kỳ</h2>
                  <p>Kỳ {execReport.period.label} — bấm một con số để mở ngay danh sách chứng từ tạo ra số đó.</p>
                </div>
                {channel && (
                  <Status variant="neutral">Đang lọc kênh: {channelLabel(channel)}</Status>
                )}
              </div>

              <div className="period-summary-bar">
                {channel ? (
                  <Link
                    href={buildReportHref(
                      reportUrlState,
                      { tab: 'chung-tu', metric: 'so', drillChannel: channel, drillPage: 1 },
                      'chi-tiet-bao-cao',
                    )}
                    className="period-stat-pill is-primary"
                    data-kpi-id={channel === 'WHOLESALE' ? 'dash-so-wholesale' : 'dash-so-ecommerce'}
                  >
                    <span className="period-stat-label">
                      {channel === 'WHOLESALE' ? 'Đơn bán sỉ' : 'Đơn sàn'}
                    </span>
                    <strong className="period-stat-value">{qty(execReport.kpis.soTotal)}</strong>
                    <span className="period-stat-action">
                      {channel === 'WHOLESALE' ? 'Xem đơn sỉ' : 'Xem đơn sàn'} <ArrowRight size={13} aria-hidden="true" />
                    </span>
                  </Link>
                ) : (
                  <>
                    <Link
                      href={buildReportHref(
                        reportUrlState,
                        { tab: 'chung-tu', metric: 'so', drillChannel: undefined, drillPage: 1 },
                        'chi-tiet-bao-cao',
                      )}
                      className="period-stat-pill is-primary"
                      data-kpi-id="dash-so-total"
                    >
                      <span className="period-stat-label">Tổng đơn</span>
                      <strong className="period-stat-value">{qty(execReport.kpis.soTotal)}</strong>
                      <span className="period-stat-action">
                        Xem tất cả đơn <ArrowRight size={13} aria-hidden="true" />
                      </span>
                    </Link>

                    <Link
                      href={buildReportHref(
                        reportUrlState,
                        { tab: 'chung-tu', metric: 'so', drillChannel: 'WHOLESALE', drillPage: 1 },
                        'chi-tiet-bao-cao',
                      )}
                      className="period-stat-pill"
                      data-kpi-id="dash-so-wholesale"
                    >
                      <span className="period-stat-label">Bán sỉ</span>
                      <strong className="period-stat-value">{qty(execReport.kpis.soWholesale)}</strong>
                      <span className="period-stat-action">
                        Xem đơn sỉ <ArrowRight size={13} aria-hidden="true" />
                      </span>
                    </Link>

                    <Link
                      href={buildReportHref(
                        reportUrlState,
                        { tab: 'chung-tu', metric: 'so', drillChannel: 'ECOMMERCE', drillPage: 1 },
                        'chi-tiet-bao-cao',
                      )}
                      className="period-stat-pill"
                      data-kpi-id="dash-so-ecommerce"
                    >
                      <span className="period-stat-label">Đơn sàn</span>
                      <strong className="period-stat-value">{qty(execReport.kpis.soEcommerce)}</strong>
                      <span className="period-stat-action">
                        Xem đơn sàn <ArrowRight size={13} aria-hidden="true" />
                      </span>
                    </Link>
                  </>
                )}
              </div>
            </section>

            <div className="dashboard-charts-grid">
              <OrdersTrendChart
                orderTrend={execReport.orderTrend}
                state={reportUrlState}
                headingId="dashboard-orders-chart-title"
                title="Số đơn bán theo kênh"
                subtitle="Bấm vào cột sỉ/sàn hoặc chọn tuần để mở ngay danh sách chứng từ."
                headerAction={
                  <Link
                    href={buildReportHref(
                      reportUrlState,
                      { tab: 'chung-tu', metric: 'so', drillChannel: channel || undefined, drillPage: 1 },
                      'chi-tiet-bao-cao',
                    )}
                    className="text-link"
                  >
                    Xem tất cả đơn trong kỳ <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                }
              />

              <ChannelMixCard report={execReport} state={reportUrlState} />
            </div>
          </>
        )}

        {!manager && (
          <OverviewKpiStrip
            title="Tổng quan công việc"
            subtitle={
              sales
                ? 'Ưu tiên chốt đơn nháp đủ tồn và theo dõi đơn đang thiếu hàng hoặc thiếu giữ.'
                : 'Ưu tiên xử lý đơn bị chặn giữ, soạn hàng, bàn giao và nhận PO.'
            }
            cards={kpiCards}
          />
        )}

        {searchFocused ? (
          <>
            {skuPanelNode}
            {salesQueuesNode}
            {warehouseQueuesNode}
            {managerQueuesNode}
          </>
        ) : (
          <>
            {salesQueuesNode}
            {warehouseQueuesNode}
            {managerQueuesNode}
            {skuPanelNode}
          </>
        )}

        <div className="home-secondary">
          <Panel
            title="Phiếu nhập gần đây"
            action={
              <Link href="/phieu-nhap" className="text-link view-all">
                Xem tất cả <ArrowRight size={15} aria-hidden="true" />
              </Link>
            }
          >
            <ReceiptList receipts={receipts} />
          </Panel>
          <section className="work-note">
            <span className="note-icon">
              {sales ? <ClipboardList size={22} aria-hidden="true" /> : warehouse ? <Truck size={22} aria-hidden="true" /> : matchIcon}
            </span>
            <div>
              <h2>{sales ? 'Đơn bán' : warehouse ? 'Hàng chờ soạn' : 'Kiểm tra sổ kho'}</h2>
              <p>
                {sales && salesOverview
                  ? salesOverview.shortageDraftOrderCount
                    ? `Có ${qty(salesOverview.shortageDraftOrderCount)} đơn nháp đang thiếu tồn khả dụng cần theo dõi.`
                    : 'Xem danh sách đơn bán sỉ và đơn sàn.'
                  : warehouse && warehouseOverview
                    ? warehouseOverview.blockedOrderCount
                      ? `Có ${qty(warehouseOverview.blockedOrderCount)} đơn cần giữ bù và ${qty(warehouseOverview.toPackCount)} đơn chờ soạn.`
                      : 'Xem đơn đã xác nhận và đang chờ soạn.'
                    : globalTotalSkus === 0
                      ? 'Tìm một SKU để đối chiếu số dư với nhật ký.'
                      : globalMismatches
                        ? `${qty(globalMismatches)} trên ${qty(globalTotalSkus)} SKU toàn kho có chênh lệch sổ.`
                        : `${qty(globalTotalSkus)} trên ${qty(globalTotalSkus)} SKU toàn kho có số dư khớp với nhật ký.`}
              </p>
              {sales || warehouse ? (
                <Link className="text-link" href="/don-ban">
                  {warehouse ? 'Xem hàng chờ soạn' : 'Xem đơn bán'} <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : products.length === 1 ? (
                <Link className="text-link" href={`${skuUrl(products[0].sku)}#nhat-ky`}>
                  Mở nhật ký kho <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  className="text-link"
                  href={reportUrlState ? buildReportHref(reportUrlState, { tab: 'ton-kho' }) : '/bao-cao?tab=ton-kho'}
                >
                  Đối soát tồn kho <ArrowRight size={15} aria-hidden="true" />
                </Link>
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
