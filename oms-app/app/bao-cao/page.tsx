import Form from 'next/form';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, ArrowRight, Download, Search } from 'lucide-react';
import { DrilldownPanel } from '@/components/reports/drilldown-panel';
import { InventoryFlowChart } from '@/components/reports/inventory-flow-chart';
import { ReportFilters } from '@/components/reports/report-filters';
import {
  buildDashboardHref,
  buildReportHref,
  resolveReportsRoute,
  type ReportUrlState,
} from '@/components/reports/url';
import { Empty, PageHead, Panel, ProductMark, Status } from '@/components/ui';
import { qty, skuUrl, unitLabel } from '@/lib/format';
import { getDemoPeriodConfig } from '@/lib/demo-reset/state';
import {
  formatVnDateTime,
  resolveGrain,
  resolveReportPeriod,
  type ReportChannelFilter,
} from '@/lib/reporting/period';
import type { ReportDrilldownMetric } from '@/lib/reporting/queries';
import {
  getExecutiveReportDetailsServer,
  getExecutiveReportServer,
  getInventoryLedgerReportServer,
} from '@/lib/reporting/server';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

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
  const rawChannel = strParam(params.channel);
  const channel: ReportChannelFilter =
    rawChannel === 'WHOLESALE' || rawChannel === 'ECOMMERCE' ? rawChannel : '';

  const route = resolveReportsRoute(params, period, grain, channel);
  if (route.kind === 'redirect-dashboard') {
    redirect(route.href);
  }

  const tab = route.tab;
  const flowUnit = strParam(params.flowUnit);
  const flowSku = strParam(params.flowSku);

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

  const backHref = buildDashboardHref({
    preset: period.preset,
    from: period.from,
    to: period.to,
    grain,
    channel,
  });

  const renderTabs = (urlState: ReportUrlState) => (
    <div className="tabs-wrap">
      <nav className="tabs-bar" aria-label="Phân hệ báo cáo và đối soát">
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
          scroll={false}
          className="tab-btn is-link-tab"
          aria-selected={tab === 'ton-kho'}
        >
          Nhập–xuất–tồn
        </Link>
        <Link
          href={buildReportHref(urlState, {
            tab: 'luong-kho',
            metric: undefined,
            drillFrom: undefined,
            drillTo: undefined,
            drillChannel: undefined,
            drillPage: undefined,
            q: undefined,
            unit: undefined,
            showZero: undefined,
            page: undefined,
          })}
          scroll={false}
          className="tab-btn is-link-tab"
          aria-selected={tab === 'luong-kho'}
        >
          Luồng kho
        </Link>
        <Link
          href={buildReportHref(urlState, {
            tab: 'chung-tu',
            metric: urlState.metric ?? 'so',
            drillPage: 1,
            q: undefined,
            unit: undefined,
            showZero: undefined,
            page: undefined,
          })}
          scroll={false}
          className="tab-btn is-link-tab"
          aria-selected={tab === 'chung-tu'}
        >
          Chứng từ
        </Link>
      </nav>
    </div>
  );

  if (tab === 'luong-kho') {
    const executive = await getExecutiveReportServer({
      period,
      grain,
      channel,
      flowUnit,
      flowSku,
    });

    const urlState: ReportUrlState = {
      tab: 'luong-kho',
      preset: period.preset,
      from: period.from,
      to: period.to,
      grain,
      channel,
      flowUnit: executive.flowScope.selectedUnit,
      flowSku: executive.flowScope.selectedSku,
    };

    return (
      <>
        <PageHead
          title="Báo cáo & đối soát"
          description={`Biến động nhập – xuất kho (ON_HAND) kỳ ${period.label} · Giờ Việt Nam (UTC+7)`}
          tag={
            <Status variant={period.isOpen ? 'warn' : 'ok'}>
              {period.isOpen ? `Tính đến ${formatVnDateTime(executive.readAt)}` : 'Kỳ đã chốt'}
            </Status>
          }
          back={{ href: backHref, label: 'Trở về Tổng quan' }}
        />

        <div className="detail-stack">
          {renderTabs(urlState)}

          <ReportFilters
            state={urlState}
            rawFrom={rawFrom}
            rawTo={rawTo}
            periodError={periodError}
            demoPeriod={demoPeriod}
          />

          <InventoryFlowChart report={executive} state={urlState} />
        </div>
      </>
    );
  }

  if (tab === 'chung-tu') {
    const activeMetric: ReportDrilldownMetric = route.metric ?? 'so';
    const effectiveDrillChannel: ReportChannelFilter =
      activeMetric === 'so' || activeMetric === 'invoice' ? drillChannel || channel : '';

    const { executive, drilldown } = await getExecutiveReportDetailsServer(
      { period, grain, channel, flowUnit, flowSku },
      {
        metric: activeMetric,
        drillFrom,
        drillTo,
        channel: effectiveDrillChannel,
        page: drillPage,
      },
    );

    const urlState: ReportUrlState = {
      tab: 'chung-tu',
      preset: period.preset,
      from: period.from,
      to: period.to,
      grain,
      channel,
      flowUnit: executive.flowScope.selectedUnit,
      flowSku: executive.flowScope.selectedSku,
      metric: activeMetric,
      drillFrom,
      drillTo,
      drillChannel: effectiveDrillChannel || undefined,
      drillPage,
    };

    const docTypes: Array<{ metric: ReportDrilldownMetric; label: string; count?: number }> = [
      { metric: 'so', label: 'Đơn bán', count: executive.kpis.soTotal },
      { metric: 'invoice', label: 'Hóa đơn hiệu lực', count: executive.kpis.invoiceCount },
      { metric: 'gr', label: 'Phiếu nhập (GR)', count: executive.kpis.grCount },
      { metric: 'shp', label: 'Phiếu xuất (SHP)', count: executive.kpis.shpCount },
      { metric: 'returns', label: 'Phiếu trả hàng', count: executive.periodExceptions.returnCount },
      { metric: 'damage', label: 'Hồ sơ hỏng kho', count: executive.periodExceptions.damageRecordCount },
      { metric: 'flow_in', label: 'Bút toán nhập kho' },
      { metric: 'flow_out', label: 'Bút toán xuất / hủy' },
    ];

    const flowScopeLabel = executive.flowScope.selectedSku
      ? `SKU ${executive.flowScope.selectedSku}`
      : `ĐVT ${unitLabel(executive.flowScope.selectedUnit)}`;

    return (
      <>
        <PageHead
          title="Báo cáo & đối soát"
          description={`Tra cứu chứng từ phát sinh kỳ ${period.label} · Giờ Việt Nam (UTC+7)`}
          tag={
            <Status variant={period.isOpen ? 'warn' : 'ok'}>
              {period.isOpen ? `Tính đến ${formatVnDateTime(executive.readAt)}` : 'Kỳ đã chốt'}
            </Status>
          }
          back={{ href: backHref, label: 'Trở về Tổng quan' }}
        />

        <div className="detail-stack">
          {renderTabs(urlState)}

          <ReportFilters
            state={urlState}
            rawFrom={rawFrom}
            rawTo={rawTo}
            periodError={periodError}
            demoPeriod={demoPeriod}
          />

          <section className="panel doc-type-panel" aria-label="Chọn loại chứng từ tra cứu">
            <div className="doc-type-strip">
              {docTypes.map(item => {
                const active = activeMetric === item.metric;
                return (
                  <Link
                    key={item.metric}
                    href={buildReportHref(urlState, {
                      tab: 'chung-tu',
                      metric: item.metric,
                      drillFrom: undefined,
                      drillTo: undefined,
                      drillChannel:
                        item.metric === 'so' || item.metric === 'invoice'
                          ? urlState.drillChannel
                          : undefined,
                      drillPage: 1,
                    })}
                    scroll={false}
                    className={`pill-link doc-type-pill${active ? ' is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span>{item.label}</span>
                    {typeof item.count === 'number' && (
                      <strong className="doc-type-count">{qty(item.count)}</strong>
                    )}
                  </Link>
                );
              })}
            </div>

            {(activeMetric === 'flow_in' || activeMetric === 'flow_out') && (
              <div className="doc-flow-scope">
                <span className="control-label">ĐVT bút toán:</span>
                <div className="preset-pills" role="group" aria-label="Chọn ĐVT bút toán kho">
                  {executive.flowScope.units.map(u => {
                    const active = !executive.flowScope.selectedSku && executive.flowScope.selectedUnit === u.base_unit;
                    return (
                      <Link
                        key={u.base_unit}
                        href={buildReportHref(urlState, {
                          tab: 'chung-tu',
                          metric: activeMetric,
                          flowUnit: u.base_unit,
                          flowSku: '',
                          drillPage: 1,
                        })}
                        scroll={false}
                        className={`pill-link${active ? ' is-active' : ''}`}
                        aria-current={active ? 'true' : undefined}
                      >
                        {unitLabel(u.base_unit)} ({u.sku_count})
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {drilldown && (
            <DrilldownPanel
              drilldown={drilldown}
              state={urlState}
              flowScopeLabel={flowScopeLabel}
            />
          )}
        </div>
      </>
    );
  }

  // Default tab: Nhập-xuất-tồn (ton-kho)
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
    channel,
    flowUnit,
    flowSku,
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
        title="Báo cáo & đối soát"
        description={`Đối soát Nhập–Xuất–Tồn vật lý (ON_HAND) kỳ ${period.label} · Giờ Việt Nam (UTC+7)`}
        tag={
          <Status variant={period.isOpen ? 'warn' : 'ok'}>
            {period.isOpen ? `Tính đến ${formatVnDateTime(ledger.readAt)}` : 'Kỳ đã chốt'}
          </Status>
        }
        back={{ href: backHref, label: 'Trở về Tổng quan' }}
      />

      <div className="detail-stack">
        {renderTabs(urlState)}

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
                  scroll={false}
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
                  scroll={false}
                  className="text-link"
                >
                  Hiện cả {qty(ledger.hiddenZeroCount)} SKU bằng 0
                </Link>
              )}
            </Empty>
          ) : (
            <>
              <div className="table-scroll">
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
              </div>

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
                      <Link
                        href={buildReportHref(urlState, { page: ledger.page - 1 })}
                        scroll={false}
                        className="btn btn-secondary"
                      >
                        <ArrowLeft size={14} aria-hidden="true" /> Trang trước
                      </Link>
                    )}
                    {ledger.page < totalPages && (
                      <Link
                        href={buildReportHref(urlState, { page: ledger.page + 1 })}
                        scroll={false}
                        className="btn btn-secondary"
                      >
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
