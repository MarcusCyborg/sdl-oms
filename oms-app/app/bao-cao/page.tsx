import Form from 'next/form';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, ArrowRight, Download, Search } from 'lucide-react';
import { DrilldownPanel } from '@/components/reports/drilldown-panel';
import { ExecutiveCharts } from '@/components/reports/executive-charts';
import { ReportFilters } from '@/components/reports/report-filters';
import { buildReportHref, type ReportUrlState } from '@/components/reports/url';
import { Empty, PageHead, Panel, ProductMark, Status } from '@/components/ui';
import { currency, qty, skuUrl, unitLabel } from '@/lib/format';
import { getDemoPeriodConfig } from '@/lib/demo-reset/state';
import {
  formatVnDateTime,
  resolveGrain,
  resolveReportPeriod,
  type ReportChannelFilter,
  type ReportTab,
} from '@/lib/reporting/period';
import type { ReportDrilldownMetric } from '@/lib/reporting/queries';
import {
  getExecutiveReportDetailsServer,
  getInventoryLedgerReportServer,
} from '@/lib/reporting/server';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

const VALID_METRICS = new Set<ReportDrilldownMetric>([
  'so',
  'invoice',
  'gr',
  'shp',
  'returns',
  'damage',
  'flow_in',
  'flow_out',
]);

function strParam(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function intParam(value: string | string[] | undefined, fallback = 1): number {
  const n = typeof value === 'string' ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const role = await getRole();
  if (role !== 'MANAGER') {
    redirect('/');
  }

  const [params, demoPeriod] = await Promise.all([searchParams, getDemoPeriodConfig()]);
  const tab: ReportTab = strParam(params.tab) === 'ton-kho' ? 'ton-kho' : 'dieu-hanh';
  const rawPreset = strParam(params.period);
  const rawParamFrom = strParam(params.from);
  const rawParamTo = strParam(params.to);
  const hasUrlPeriod = Boolean(rawPreset || rawParamFrom || rawParamTo);
  const periodResolution = resolveReportPeriod(
    {
      preset: rawPreset || null,
      from: rawParamFrom || null,
      to: rawParamTo || null,
    },
    undefined,
    demoPeriod,
  );

  const period = periodResolution.ok ? periodResolution.period : periodResolution.fallbackPeriod;
  const periodError = periodResolution.ok ? null : periodResolution.error;
  const rawFrom = periodResolution.ok ? period.from : periodResolution.rawFrom;
  const rawTo = periodResolution.ok ? period.to : periodResolution.rawTo;

  const rawGrain = strParam(params.grain);
  const grain =
    !rawGrain && !hasUrlPeriod && demoPeriod
      ? demoPeriod.grain
      : resolveGrain(rawGrain || null, period.dayCount);
  const chart = strParam(params.chart) === 'flow' ? 'flow' : 'orders';
  const rawChannel = strParam(params.channel);
  const channel: ReportChannelFilter =
    rawChannel === 'WHOLESALE' || rawChannel === 'ECOMMERCE' ? rawChannel : '';
  const flowUnit = strParam(params.flowUnit);
  const flowSku = strParam(params.flowSku);

  const rawMetric = strParam(params.metric);
  const activeMetric = VALID_METRICS.has(rawMetric as ReportDrilldownMetric)
    ? (rawMetric as ReportDrilldownMetric)
    : undefined;
  const drillFrom = strParam(params.drillFrom) || undefined;
  const drillTo = strParam(params.drillTo) || undefined;
  const rawDrillChannel = strParam(params.drillChannel);
  const drillChannel: ReportChannelFilter =
    rawDrillChannel === 'WHOLESALE' || rawDrillChannel === 'ECOMMERCE' ? rawDrillChannel : '';
  const drillPage = intParam(params.drillPage, 1);

  const q = strParam(params.q).slice(0, 100);
  const unit = strParam(params.unit);
  const showZero = strParam(params.showZero) === '1';
  const page = intParam(params.page, 1);

  if (tab === 'dieu-hanh') {
    const { executive, drilldown } = await getExecutiveReportDetailsServer(
      { period, grain, channel, flowUnit, flowSku },
      activeMetric ? { metric: activeMetric, drillFrom, drillTo, channel: drillChannel, page: drillPage } : undefined,
    );

    const urlState: ReportUrlState = {
      tab: 'dieu-hanh',
      preset: period.preset,
      from: period.from,
      to: period.to,
      grain,
      chart,
      channel,
      flowUnit: executive.flowScope.selectedUnit,
      flowSku: executive.flowScope.selectedSku,
      metric: activeMetric,
      drillFrom,
      drillTo,
      drillChannel: channel || drillChannel || undefined,
      drillPage,
    };

    const totalCurrentPending =
      executive.currentQueue.pendingDamageCount + executive.currentQueue.pendingReturnWriteOffCount;

    return (
      <>
        <PageHead
          title="Báo cáo quản trị"
          description={`Kỳ ${period.label} · Múi giờ Việt Nam (UTC+7)`}
          tag={
            <Status variant={period.isOpen ? 'warn' : 'ok'}>
              {period.isOpen ? `Tính đến ${formatVnDateTime(executive.readAt)}` : 'Kỳ đã chốt'}
            </Status>
          }
          back={{ href: '/', label: 'Tổng quan quản trị' }}
        />

        <div className="detail-stack">
          <div className="tabs-wrap">
            <nav className="tabs-bar" aria-label="Phân hệ báo cáo quản trị">
              <Link
                href={buildReportHref(urlState, { tab: 'dieu-hanh' })}
                className="tab-btn is-link-tab"
                aria-selected="true"
              >
                Điều hành
              </Link>
              <Link
                href={buildReportHref(urlState, {
                  tab: 'ton-kho',
                  metric: undefined,
                  drillFrom: undefined,
                  drillTo: undefined,
                  drillChannel: undefined,
                  drillPage: undefined,
                  page: 1,
                })}
                className="tab-btn is-link-tab"
                aria-selected="false"
              >
                Nhập–xuất–tồn
              </Link>
            </nav>
          </div>

          <ReportFilters
            state={urlState}
            rawFrom={rawFrom}
            rawTo={rawTo}
            periodError={periodError}
            demoPeriod={demoPeriod}
          />

          <section className="kpi-strip" aria-labelledby="exec-kpi-heading">
            <div className="kpi-strip-head">
              <div>
                <h2 id="exec-kpi-heading">Chỉ số trong kỳ</h2>
                <p>Bấm vào từng thẻ để mở danh sách chứng từ cấu thành con số theo đúng điều kiện kỳ.</p>
              </div>
            </div>
            <div className="kpi-grid">
              <Link
                href={buildReportHref(
                  urlState,
                  { metric: 'so', drillFrom: undefined, drillTo: undefined, drillChannel: undefined, drillPage: 1 },
                  'chi-tiet-bao-cao',
                )}
                className="kpi-card tone-ok"
                data-kpi-id="report-so"
              >
                <div className="kpi-card-top">
                  <span className="kpi-label">Đơn bán mới</span>
                  <span className="kpi-scope">Trong kỳ</span>
                </div>
                <div className="kpi-value-row">
                  <strong className="kpi-value">{qty(executive.kpis.soTotal)}</strong>
                  <span className="kpi-unit">đơn</span>
                </div>
                <div className="kpi-subtext">
                  Bán sỉ: {qty(executive.kpis.soWholesale)} · Đơn sàn: {qty(executive.kpis.soEcommerce)}
                </div>
                <div className="kpi-foot">
                  <span>Mở danh sách đơn bán</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </div>
              </Link>

              <Link
                href={buildReportHref(
                  urlState,
                  { metric: 'invoice', drillFrom: undefined, drillTo: undefined, drillChannel: undefined, drillPage: 1 },
                  'chi-tiet-bao-cao',
                )}
                className="kpi-card tone-ok"
                data-kpi-id="report-invoice"
              >
                <div className="kpi-card-top">
                  <span className="kpi-label">Giá trị hóa đơn còn hiệu lực</span>
                  <span className="kpi-scope">Cuối kỳ</span>
                </div>
                <div className="kpi-value-row">
                  <strong className="kpi-value kpi-value-money">{currency(executive.kpis.invoiceValueVnd)}</strong>
                </div>
                <div className="kpi-subtext">
                  {qty(executive.kpis.invoiceCount)} hóa đơn còn hiệu lực · {qty(executive.kpis.invoiceVoidedInPeriodCount)} đã void trong kỳ (không phải tiền đã thu)
                </div>
                <div className="kpi-foot">
                  <span>Mở danh sách hóa đơn</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </div>
              </Link>

              <Link
                href={buildReportHref(
                  urlState,
                  { metric: 'gr', drillFrom: undefined, drillTo: undefined, drillChannel: undefined, drillPage: 1 },
                  'chi-tiet-bao-cao',
                )}
                className="kpi-card tone-neutral"
                data-kpi-id="report-gr"
              >
                <div className="kpi-card-top">
                  <span className="kpi-label">Phiếu nhập thực nhận (GR)</span>
                  <span className="kpi-scope">Trong kỳ</span>
                </div>
                <div className="kpi-value-row">
                  <strong className="kpi-value">{qty(executive.kpis.grCount)}</strong>
                  <span className="kpi-unit">phiếu</span>
                </div>
                <div className="kpi-subtext">Đếm theo phiếu nhập kho thực tế (không đếm PO chờ duyệt)</div>
                <div className="kpi-foot">
                  <span>Mở danh sách GR</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </div>
              </Link>

              <Link
                href={buildReportHref(
                  urlState,
                  { metric: 'shp', drillFrom: undefined, drillTo: undefined, drillChannel: undefined, drillPage: 1 },
                  'chi-tiet-bao-cao',
                )}
                className="kpi-card tone-neutral"
                data-kpi-id="report-shp"
              >
                <div className="kpi-card-top">
                  <span className="kpi-label">Phiếu xuất đã bàn giao (SHP)</span>
                  <span className="kpi-scope">Trong kỳ</span>
                </div>
                <div className="kpi-value-row">
                  <strong className="kpi-value">{qty(executive.kpis.shpCount)}</strong>
                  <span className="kpi-unit">phiếu</span>
                </div>
                <div className="kpi-subtext">Đếm theo phiếu xuất đã bàn giao vận chuyển</div>
                <div className="kpi-foot">
                  <span>Mở danh sách SHP</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </div>
              </Link>
            </div>
          </section>

          <ExecutiveCharts report={executive} state={urlState} />

          {drilldown && <DrilldownPanel drilldown={drilldown} state={urlState} />}

          <div className="report-exceptions-grid">
            <Panel
              title="Ngoại lệ phát sinh trong kỳ"
              intro={`Lọc theo ngày lập chứng từ trong kỳ ${period.label}.`}
            >
              <ul className="document-list">
                <li>
                  <div>
                    <strong>Phiếu trả hàng sau xuất</strong>
                    <span className="cell-sub">
                      Trong đó {qty(executive.periodExceptions.returnWithDamagedCount)} phiếu có hàng hoàn hỏng
                    </span>
                  </div>
                  <div className="inline-actions">
                    <strong>{qty(executive.periodExceptions.returnCount)} phiếu</strong>
                    <Link
                      href={buildReportHref(
                        urlState,
                        { metric: 'returns', drillFrom: undefined, drillTo: undefined, drillPage: 1 },
                        'chi-tiet-bao-cao',
                      )}
                      className="text-link"
                    >
                      Xem chi tiết
                    </Link>
                  </div>
                </li>
                <li>
                  <div>
                    <strong>Hồ sơ hỏng tại kho được ghi nhận</strong>
                    <span className="cell-sub">Tính theo ngày lập hồ sơ cách ly (damage_records.created_at)</span>
                  </div>
                  <div className="inline-actions">
                    <strong>{qty(executive.periodExceptions.damageRecordCount)} hồ sơ</strong>
                    <Link
                      href={buildReportHref(
                        urlState,
                        { metric: 'damage', drillFrom: undefined, drillTo: undefined, drillPage: 1 },
                        'chi-tiet-bao-cao',
                      )}
                      className="text-link"
                    >
                      Xem chi tiết
                    </Link>
                  </div>
                </li>
              </ul>
            </Panel>

            <Panel
              title="Đang cần xử lý"
              intro="Hàng đợi vận hành trực tiếp — dùng chung nguồn với Trang chủ."
              action={<Status variant="neutral">Hiện tại – không đổi theo kỳ</Status>}
            >
              <ul className="document-list">
                <li>
                  <div>
                    <strong>PO chờ Quản lý duyệt</strong>
                    <span className="cell-sub">Trạng thái PENDING_APPROVAL chưa phê duyệt</span>
                  </div>
                  <div className="inline-actions">
                    <strong>{qty(executive.currentQueue.pendingPoCount)} PO</strong>
                    <Link href="/don-mua?queue=pending-approval" className="text-link">Mở hàng đợi</Link>
                  </div>
                </li>
                <li>
                  <div>
                    <strong>Hồ sơ hỏng chờ duyệt hủy</strong>
                    <span className="cell-sub">
                      Cách ly kho (Q): {qty(executive.currentQueue.pendingDamageCount)} · Hoàn hỏng (D):{' '}
                      {qty(executive.currentQueue.pendingReturnWriteOffCount)}
                    </span>
                  </div>
                  <div className="inline-actions">
                    <strong>{qty(totalCurrentPending)} hồ sơ</strong>
                    <Link href="/hang-hong?queue=pending-exceptions" className="text-link">Mở hàng đợi</Link>
                  </div>
                </li>
                <li>
                  <div>
                    <strong>Đơn bán bị chặn bàn giao</strong>
                    <span className="cell-sub">Đơn xác nhận/đang soạn thiếu giữ ít nhất 1 dòng</span>
                  </div>
                  <div className="inline-actions">
                    <strong>{qty(executive.currentQueue.blockedOrderCount)} đơn</strong>
                    <Link href="/don-ban?queue=blocked" className="text-link">Mở hàng đợi</Link>
                  </div>
                </li>
                <li>
                  <div>
                    <strong>SKU lệch sổ kho (H/R/Q/D)</strong>
                    <span className="cell-sub">Kiểm tra trên toàn bộ danh mục SKU</span>
                  </div>
                  <div className="inline-actions">
                    <Status variant={executive.currentQueue.mismatchSkuCount > 0 ? 'danger' : 'ok'}>
                      {qty(executive.currentQueue.mismatchSkuCount)} SKU
                    </Status>
                    <Link
                      href={executive.currentQueue.mismatchSkuCount > 0 ? '/?mismatch=1#sku-table' : '/#sku-table'}
                      className="text-link"
                    >
                      Đối chiếu
                    </Link>
                  </div>
                </li>
              </ul>
            </Panel>
          </div>
        </div>
      </>
    );
  }

  // Tab: Nhập-xuất-tồn (ton-kho)
  const ledger = await getInventoryLedgerReportServer({
    period,
    q,
    unit,
    showZero,
    page,
    pageSize: 25,
    paginate: true,
  });

  const urlState: ReportUrlState = {
    tab: 'ton-kho',
    preset: period.preset,
    from: period.from,
    to: period.to,
    grain,
    chart,
    channel,
    flowUnit: '',
    flowSku: '',
    q,
    unit,
    showZero,
    page: ledger.page,
  };

  const csvParams = new URLSearchParams({
    period: period.preset,
    from: period.from,
    to: period.to,
  });
  if (q) csvParams.set('q', q);
  if (unit) csvParams.set('unit', unit);
  if (showZero) csvParams.set('showZero', '1');

  const totalPages = Math.max(1, Math.ceil(ledger.total / ledger.pageSize));

  return (
    <>
      <PageHead
        title="Báo cáo quản trị"
        description={`Đối soát Nhập–Xuất–Tồn vật lý (ON_HAND) kỳ ${period.label} · Giờ Việt Nam (UTC+7)`}
        tag={
          <Status variant={period.isOpen ? 'warn' : 'ok'}>
            {period.isOpen ? `Tính đến ${formatVnDateTime(ledger.readAt)}` : 'Kỳ đã chốt'}
          </Status>
        }
        back={{ href: '/', label: 'Tổng quan quản trị' }}
      />

      <div className="detail-stack">
        <div className="tabs-wrap">
          <nav className="tabs-bar" aria-label="Phân hệ báo cáo quản trị">
            <Link
              href={buildReportHref(urlState, {
                tab: 'dieu-hanh',
                q: undefined,
                unit: undefined,
                showZero: undefined,
                page: undefined,
              })}
              className="tab-btn is-link-tab"
              aria-selected="false"
            >
              Điều hành
            </Link>
            <Link
              href={buildReportHref(urlState, { tab: 'ton-kho' })}
              className="tab-btn is-link-tab"
              aria-selected="true"
            >
              Nhập–xuất–tồn
            </Link>
          </nav>
        </div>

        <ReportFilters
          state={urlState}
          rawFrom={rawFrom}
          rawTo={rawTo}
          periodError={periodError}
          demoPeriod={demoPeriod}
        />

        <Panel
          title={`Bảng đối soát Nhập–Xuất–Tồn (${qty(ledger.total)} SKU)`}
          intro="Chỉ tính tồn vật lý (ON_HAND). Bấm mã SKU để mở nhật ký kho đã lọc đúng kỳ và bucket ON_HAND."
          action={
            <div className="inline-actions">
              <a href={`/bao-cao/xuat?${csvParams.toString()}`} download className="btn btn-secondary">
                <Download size={16} aria-hidden="true" />
                Xuất CSV
              </a>
              <a href={`/bao-cao/xuat?format=xlsx&${csvParams.toString()}`} download className="btn btn-primary">
                <Download size={16} aria-hidden="true" />
                Xuất Excel (.xlsx)
              </a>
            </div>
          }
        >
          <Form action="/bao-cao" className="filter-toolbar ledger-filter-form">
            <input type="hidden" name="tab" value="ton-kho" />
            <input type="hidden" name="period" value={period.preset} />
            <input type="hidden" name="from" value={period.from} />
            <input type="hidden" name="to" value={period.to} />

            <div className="ledger-filter-inputs">
              <div className="filter-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  name="q"
                  defaultValue={q}
                  placeholder="Tìm mã SKU hoặc tên sản phẩm..."
                  aria-label="Tìm SKU hoặc tên trong bảng Nhập-Xuất-Tồn"
                />
              </div>

              <select
                name="unit"
                defaultValue={unit}
                aria-label="Lọc theo đơn vị cơ sở"
                className="ledger-unit-select"
              >
                <option value="">Tất cả ĐVT cơ sở</option>
                {ledger.availableUnits.map(u => (
                  <option key={u} value={u}>
                    {unitLabel(u)} ({u})
                  </option>
                ))}
              </select>

              <label className="ledger-zero-check">
                <input type="checkbox" name="showZero" value="1" defaultChecked={showZero} />
                <span>
                  Hiện cả SKU bằng 0 toàn dòng
                  {ledger.hiddenZeroCount > 0 ? ` (đang ẩn ${qty(ledger.hiddenZeroCount)} mã)` : ''}
                </span>
              </label>

              <button type="submit" className="btn btn-secondary">
                Lọc bảng
              </button>

              {(q || unit || showZero) && (
                <Link
                  href={buildReportHref(urlState, { q: '', unit: '', showZero: false, page: 1 })}
                  className="text-link"
                >
                  Xóa lọc bảng
                </Link>
              )}
            </div>
          </Form>

          {ledger.rows.length === 0 ? (
            <Empty
              kind="inventory"
              title="Không có SKU phù hợp bộ lọc"
              text="Không có SKU nào phát sinh hoặc còn tồn trong kỳ khớp điều kiện tìm kiếm."
            >
              {ledger.hiddenZeroCount > 0 && !showZero && (
                <Link
                  href={buildReportHref(urlState, { showZero: true, page: 1 })}
                  className="text-link"
                >
                  Hiện cả {qty(ledger.hiddenZeroCount)} SKU bằng 0
                </Link>
              )}
            </Empty>
          ) : (
            <>
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">SKU / Sản phẩm</th>
                    <th scope="col">ĐVT</th>
                    <th scope="col">H đầu kỳ</th>
                    <th scope="col">Nhập mua</th>
                    <th scope="col">Hoàn tốt</th>
                    <th scope="col">Xuất bán</th>
                    <th scope="col">Hủy hỏng tại kho</th>
                    <th scope="col">H cuối kỳ</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.rows.map(row => {
                    const u = unitLabel(row.base_unit);
                    const skuHref = `${skuUrl(row.sku)}?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}&bucket=ON_HAND#nhat-ky`;
                    return (
                      <tr key={row.id}>
                        <th scope="row">
                          <div className="product-cell product-cell-compact">
                            <ProductMark sku={row.sku} alt={row.name} size="sm" />
                            <div>
                              <Link href={skuHref} className="text-link code">{row.sku}</Link>
                              <small className="cell-sub">
                                {row.name}
                                {!row.is_active && <span className="status neutral inline-status-tag">Ngừng bán</span>}
                              </small>
                            </div>
                          </div>
                        </th>
                        <td data-label="ĐVT">{u}</td>
                        <td data-label="H đầu kỳ"><strong>{qty(row.opening_h)}</strong></td>
                        <td data-label="Nhập mua">
                          {row.stock_in > 0 ? (
                            <span className="num-pill in">+{qty(row.stock_in)} ↑</span>
                          ) : (
                            <span className="num-zero">0</span>
                          )}
                        </td>
                        <td data-label="Hoàn tốt">
                          {row.return_restock > 0 ? (
                            <span className="num-pill in">+{qty(row.return_restock)} ↑</span>
                          ) : (
                            <span className="num-zero">0</span>
                          )}
                        </td>
                        <td data-label="Xuất bán">
                          {row.ship_out > 0 ? (
                            <span className="num-pill out">−{qty(row.ship_out)} ↓</span>
                          ) : (
                            <span className="num-zero">0</span>
                          )}
                        </td>
                        <td data-label="Hủy hỏng tại kho">
                          {row.write_off > 0 ? (
                            <span className="num-pill out">−{qty(row.write_off)} ↓</span>
                          ) : (
                            <span className="num-zero">0</span>
                          )}
                        </td>
                        <td data-label="H cuối kỳ"><strong>{qty(row.closing_h)}</strong></td>
                      </tr>
                    );
                  })}
                </tbody>
                {ledger.totals && (
                  <tfoot>
                    <tr className="ledger-totals-row">
                      <th scope="row">Tổng cộng ({unitLabel(ledger.totals.base_unit)})</th>
                      <td>{unitLabel(ledger.totals.base_unit)}</td>
                      <td><strong>{qty(ledger.totals.opening_h)}</strong></td>
                      <td><strong>+{qty(ledger.totals.stock_in)}</strong></td>
                      <td><strong>+{qty(ledger.totals.return_restock)}</strong></td>
                      <td><strong>−{qty(ledger.totals.ship_out)}</strong></td>
                      <td><strong>−{qty(ledger.totals.write_off)}</strong></td>
                      <td><strong>{qty(ledger.totals.closing_h)}</strong></td>
                    </tr>
                  </tfoot>
                )}
              </table>

              <div className="panel-foot">
                <span>
                  Công thức đối soát: <strong>H cuối kỳ = H đầu kỳ + Nhập mua + Hoàn tốt − Xuất bán − Hủy hỏng tại kho</strong>
                  {!ledger.totals && ledger.rows.length > 0
                    ? ' · Không cộng tổng ngang các ĐVT khác nhau (chai / gói); chọn 1 ĐVT để xem dòng tổng.'
                    : ''}
                </span>
              </div>

              {totalPages > 1 && (
                <div className="pagination-bar">
                  <span>Trang {qty(ledger.page)} / {qty(totalPages)} ({qty(ledger.total)} SKU)</span>
                  <div className="inline-actions">
                    {ledger.page > 1 && (
                      <Link href={buildReportHref(urlState, { page: ledger.page - 1 })} className="btn btn-secondary">
                        <ArrowLeft size={14} aria-hidden="true" /> Trang trước
                      </Link>
                    )}
                    {ledger.page < totalPages && (
                      <Link href={buildReportHref(urlState, { page: ledger.page + 1 })} className="btn btn-secondary">
                        Trang sau <ArrowRight size={14} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
