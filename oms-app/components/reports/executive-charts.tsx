'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { currency, qty, unitLabel } from '@/lib/format';
import type { ExecutiveReportData } from '@/lib/reporting/queries';
import { buildReportHref, type ReportUrlState } from './url';

function niceMax(value: number): number {
  if (value <= 0) return 4;
  if (value <= 4) return 4;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const frac = value / base;
  if (frac <= 1.2) return Math.ceil(1.2 * base);
  if (frac <= 2) return 2 * base;
  if (frac <= 5) return 5 * base;
  return 10 * base;
}

export function ExecutiveCharts({
  report,
  state,
}: {
  report: ExecutiveReportData;
  state: ReportUrlState;
}) {
  const router = useRouter();
  const [showTable, setShowTable] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const isFlow = state.chart === 'flow';
  const flowUnitLabel = unitLabel(report.flowScope.selectedUnit);

  const orderTotals = useMemo(() => {
    let w = 0;
    let e = 0;
    for (const p of report.orderTrend) {
      w += p.wholesale;
      e += p.ecommerce;
    }
    return { wholesale: w, ecommerce: e, total: w + e };
  }, [report.orderTrend]);

  const flowTotals = useMemo(() => {
    let inbound = 0;
    let outbound = 0;
    for (const p of report.flowTrend) {
      inbound += p.inboundTotal;
      outbound += p.outboundTotal;
    }
    return { inbound, outbound };
  }, [report.flowTrend]);

  const activeBucketOrder =
    activeIndex !== null && report.orderTrend[activeIndex]
      ? report.orderTrend[activeIndex]
      : report.orderTrend[report.orderTrend.length - 1] ?? null;

  const activeBucketFlow =
    activeIndex !== null && report.flowTrend[activeIndex]
      ? report.flowTrend[activeIndex]
      : report.flowTrend[report.flowTrend.length - 1] ?? null;

  // Orders SVG geometry
  const orderCount = Math.max(1, report.orderTrend.length);
  const slotWidth = Math.max(46, Math.min(78, Math.floor(660 / orderCount)));
  const svgPadLeft = 46;
  const svgPadRight = 16;
  const svgPadTop = 18;
  const svgPadBottom = 40;
  const orderPlotHeight = 200;
  const orderSvgWidth = Math.max(460, svgPadLeft + svgPadRight + orderCount * slotWidth);
  const orderSvgHeight = svgPadTop + orderPlotHeight + svgPadBottom;
  const orderMaxVal = niceMax(
    Math.max(1, ...report.orderTrend.map(p => Math.max(p.wholesale, p.ecommerce))),
  );
  const orderTicks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(orderMaxVal * f));

  // Diverging flow SVG geometry
  const flowCount = Math.max(1, report.flowTrend.length);
  const flowSlotWidth = Math.max(46, Math.min(78, Math.floor(660 / flowCount)));
  const flowHalfHeight = 104;
  const flowSvgWidth = Math.max(460, svgPadLeft + svgPadRight + flowCount * flowSlotWidth);
  const flowZeroY = svgPadTop + flowHalfHeight;
  const flowSvgHeight = svgPadTop + flowHalfHeight * 2 + svgPadBottom;
  const flowMaxVal = niceMax(
    Math.max(1, ...report.flowTrend.map(p => Math.max(p.inboundTotal, p.outboundTotal))),
  );
  const flowTicks = [flowMaxVal, Math.round(flowMaxVal / 2), 0, Math.round(flowMaxVal / 2), flowMaxVal];

  const totalInvoiceNum = Number(report.channelMix.totalValueVnd);
  const hasInvoiceValue = totalInvoiceNum > 0;
  const wholesalePct = report.channelMix.wholesaleSharePct ?? 0;
  const ecommercePct = report.channelMix.ecommerceSharePct ?? 0;

  return (
    <div className="report-grid">
      <section className="panel chart-card" aria-labelledby="trend-chart-title">
        <div className="panel-head">
          <div>
            <h2 id="trend-chart-title">
              {isFlow
                ? `Luồng nhập – xuất kho qua trục 0 (${report.flowScope.selectedSku ? `SKU ${report.flowScope.selectedSku}` : `ĐVT: ${flowUnitLabel}`})`
                : 'Xu hướng đơn bán theo kênh (Sỉ / Sàn)'}
            </h2>
            <p>
              {isFlow
                ? `Chỉ tính bucket tồn vật lý (ON_HAND) bằng ${flowUnitLabel}. Bấm vào cột trên/dưới để mở danh sách giao dịch.`
                : 'Đếm số đơn bán theo ngày lập. Bấm vào cột bất kỳ để xem danh sách đơn trong khoảng thời gian đó.'}
            </p>
          </div>
          <div className="preset-pills" role="group" aria-label="Chế độ biểu đồ chính">
            <Link
              href={buildReportHref(state, { chart: 'orders' })}
              className={`pill-link${!isFlow ? ' is-active' : ''}`}
              aria-current={!isFlow ? 'true' : undefined}
            >
              Đơn bán
            </Link>
            <Link
              href={buildReportHref(state, { chart: 'flow' })}
              className={`pill-link${isFlow ? ' is-active' : ''}`}
              aria-current={isFlow ? 'true' : undefined}
            >
              Luồng kho
            </Link>
          </div>
        </div>

        {isFlow && (
          <div className="flow-scope-bar">
            <div className="flow-scope-units" role="group" aria-label="Chọn đơn vị cơ sở cho biểu đồ luồng kho">
              <span className="control-label">ĐVT cơ sở:</span>
              {report.flowScope.units.map(u => {
                const active = !report.flowScope.selectedSku && report.flowScope.selectedUnit === u.base_unit;
                return (
                  <Link
                    key={u.base_unit}
                    href={buildReportHref(state, {
                      chart: 'flow',
                      flowUnit: u.base_unit,
                      flowSku: '',
                    })}
                    className={`pill-link${active ? ' is-active' : ''}`}
                    aria-current={active ? 'true' : undefined}
                  >
                    {unitLabel(u.base_unit)} ({u.sku_count})
                  </Link>
                );
              })}
            </div>

            <div className="flow-scope-sku">
              <label htmlFor="flow-sku-select">Hoặc xem riêng 1 SKU:</label>
              <select
                id="flow-sku-select"
                value={report.flowScope.selectedSku}
                onChange={e => {
                  const nextSku = e.currentTarget.value;
                  router.push(
                    buildReportHref(state, {
                      chart: 'flow',
                      flowSku: nextSku,
                      flowUnit: nextSku ? '' : report.flowScope.selectedUnit,
                    }),
                  );
                }}
              >
                <option value="">Tất cả SKU ({flowUnitLabel})</option>
                {report.flowScope.skus.map(s => (
                  <option key={s.sku} value={s.sku}>
                    {s.sku} · {s.name} ({unitLabel(s.base_unit)}{!s.is_active ? ' · Ngừng bán' : ''})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="chart-body">
          <div className="chart-legend-row">
            {!isFlow ? (
              <div className="chart-legend">
                <span className="legend-item">
                  <span className="legend-swatch swatch-wholesale" aria-hidden="true" />
                  Bán sỉ: <strong>{qty(orderTotals.wholesale)}</strong> đơn
                </span>
                <span className="legend-item">
                  <span className="legend-swatch swatch-ecom" aria-hidden="true" />
                  Đơn sàn: <strong>{qty(orderTotals.ecommerce)}</strong> đơn
                </span>
              </div>
            ) : (
              <div className="chart-legend">
                <span className="legend-item">
                  <span className="legend-swatch swatch-in" aria-hidden="true" />
                  Vào (Nhập + Hoàn tốt): <strong className="positive">+{qty(flowTotals.inbound)} {flowUnitLabel}</strong>
                </span>
                <span className="legend-item">
                  <span className="legend-swatch swatch-out" aria-hidden="true" />
                  Ra (Xuất + Hủy kho): <strong className="warning-text">−{qty(flowTotals.outbound)} {flowUnitLabel}</strong>
                </span>
              </div>
            )}

            <button
              type="button"
              className="btn btn-secondary chart-table-toggle"
              aria-expanded={showTable}
              onClick={() => setShowTable(prev => !prev)}
            >
              {showTable ? 'Ẩn bảng số liệu' : 'Xem bảng số liệu'}
            </button>
          </div>

          {/* Interactive Readout (accessible via hover, focus, or tap) */}
          {!isFlow && activeBucketOrder && (
            <div className="chart-readout" aria-live="polite">
              <span>
                <strong>{activeBucketOrder.fullLabel}</strong>
                {' · '}
                Bán sỉ: <strong>{qty(activeBucketOrder.wholesale)}</strong> đơn
                {' · '}
                Đơn sàn: <strong>{qty(activeBucketOrder.ecommerce)}</strong> đơn
                {' · '}
                Tổng: <strong>{qty(activeBucketOrder.total)}</strong> đơn
              </span>
              <Link
                href={buildReportHref(
                  state,
                  {
                    metric: 'so',
                    drillFrom: activeBucketOrder.from,
                    drillTo: activeBucketOrder.to,
                    drillChannel: state.channel,
                    drillPage: 1,
                  },
                  'chi-tiet-bao-cao',
                )}
                className="text-link"
              >
                Mở danh sách đơn kỳ này
              </Link>
            </div>
          )}

          {isFlow && activeBucketFlow && (
            <div className="chart-readout" aria-live="polite">
              <span>
                <strong>{activeBucketFlow.fullLabel}</strong>
                {' · '}
                Vào: <strong className="positive">+{qty(activeBucketFlow.inboundTotal)} {flowUnitLabel}</strong>
                {' '}(Nhập {qty(activeBucketFlow.stockIn)}, Hoàn tốt {qty(activeBucketFlow.returnRestock)})
                {' · '}
                Ra: <strong className="warning-text">−{qty(activeBucketFlow.outboundTotal)} {flowUnitLabel}</strong>
                {' '}(Xuất {qty(activeBucketFlow.shipOut)}, Hủy {qty(activeBucketFlow.writeOff)})
              </span>
              <span className="inline-actions">
                <Link
                  href={buildReportHref(
                    state,
                    {
                      metric: 'flow_in',
                      drillFrom: activeBucketFlow.from,
                      drillTo: activeBucketFlow.to,
                      drillPage: 1,
                    },
                    'chi-tiet-bao-cao',
                  )}
                  className="text-link"
                >
                  Xem nhập
                </Link>
                <Link
                  href={buildReportHref(
                    state,
                    {
                      metric: 'flow_out',
                      drillFrom: activeBucketFlow.from,
                      drillTo: activeBucketFlow.to,
                      drillPage: 1,
                    },
                    'chi-tiet-bao-cao',
                  )}
                  className="text-link"
                >
                  Xem xuất/hủy
                </Link>
              </span>
            </div>
          )}

          <div className="chart-scroll">
            {!isFlow ? (
              <svg
                className="chart-svg"
                style={{ minWidth: orderSvgWidth }}
                viewBox={`0 0 ${orderSvgWidth} ${orderSvgHeight}`}
                role="group"
                aria-label="Biểu đồ cột so sánh số đơn bán sỉ và đơn sàn theo thời gian"
              >
                <defs>
                  <pattern id="pattern-ecom" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="6" height="6" fill="var(--chart-ecom)" />
                    <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.45)" strokeWidth="2" />
                  </pattern>
                </defs>
                {orderTicks.map((tick, idx) => {
                  const y = svgPadTop + orderPlotHeight - (tick / orderMaxVal) * orderPlotHeight;
                  return (
                    <g key={`tick-${idx}`}>
                      <line x1={svgPadLeft} y1={y} x2={orderSvgWidth - svgPadRight} y2={y} className="chart-gridline" />
                      <text x={svgPadLeft - 8} y={y + 4} textAnchor="end" className="chart-axis-text">
                        {qty(tick)}
                      </text>
                    </g>
                  );
                })}
                {report.orderTrend.map((point, idx) => {
                  const xCenter = svgPadLeft + idx * slotWidth + slotWidth / 2;
                  const barW = Math.min(20, Math.max(10, Math.floor(slotWidth * 0.28)));
                  const gap = 4;
                  const hW = (point.wholesale / orderMaxVal) * orderPlotHeight;
                  const hE = (point.ecommerce / orderMaxVal) * orderPlotHeight;
                  const baseY = svgPadTop + orderPlotHeight;
                  const barHref = (channel: 'WHOLESALE' | 'ECOMMERCE') => buildReportHref(
                    state, { metric: 'so', drillFrom: point.from, drillTo: point.to, drillChannel: channel, drillPage: 1 },
                    'chi-tiet-bao-cao',
                  );
                  const isFocused = activeIndex === idx;
                  return (
                    <g key={point.key} className={`chart-slot${isFocused ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)} onFocus={() => setActiveIndex(idx)}>
                      <rect
                        x={svgPadLeft + idx * slotWidth + 2}
                        y={svgPadTop}
                        width={slotWidth - 4}
                        height={orderPlotHeight}
                        rx="6"
                        className="chart-slot-bg"
                      />
                      {point.wholesale > 0 && (
                        <a href={barHref('WHOLESALE')} aria-label={`${point.fullLabel} · Bán sỉ: ${point.wholesale} đơn`}>
                        <rect
                          x={xCenter - barW - gap / 2}
                          y={baseY - Math.max(3, hW)}
                          width={barW}
                          height={Math.max(3, hW)}
                          rx="3"
                          className="bar-wholesale"
                        />
                        </a>
                      )}
                      {point.ecommerce > 0 && (
                        <a href={barHref('ECOMMERCE')} aria-label={`${point.fullLabel} · Đơn sàn: ${point.ecommerce} đơn`}>
                        <rect
                          x={xCenter + gap / 2}
                          y={baseY - Math.max(3, hE)}
                          width={barW}
                          height={Math.max(3, hE)}
                          rx="3"
                          fill="url(#pattern-ecom)"
                        />
                        </a>
                      )}
                      {point.total > 0 && (
                        <text
                          x={xCenter}
                          y={Math.min(baseY - Math.max(hW, hE) - 5, baseY - 8)}
                          textAnchor="middle"
                          className="chart-value-label"
                        >
                          {qty(point.total)}
                        </text>
                      )}
                      <text x={xCenter} y={baseY + 18} textAnchor="middle" className="chart-axis-text">
                        {point.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            ) : (
              <svg
                className="chart-svg"
                style={{ minWidth: flowSvgWidth }}
                viewBox={`0 0 ${flowSvgWidth} ${flowSvgHeight}`}
                role="group"
                aria-label={`Biểu đồ nhập xuất kho qua trục 0 theo ${flowUnitLabel}`}
              >
                <defs>
                  <pattern id="pattern-flow-out" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                    <rect width="6" height="6" fill="var(--chart-out)" />
                    <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.45)" strokeWidth="2" />
                  </pattern>
                </defs>
                {flowTicks.map((tick, idx) => {
                  let y = flowZeroY;
                  let labelText = '0';
                  if (idx === 0) {
                    y = svgPadTop;
                    labelText = `+${qty(tick)}`;
                  } else if (idx === 1) {
                    y = svgPadTop + flowHalfHeight / 2;
                    labelText = `+${qty(tick)}`;
                  } else if (idx === 2) {
                    y = flowZeroY;
                    labelText = '0';
                  } else if (idx === 3) {
                    y = flowZeroY + flowHalfHeight / 2;
                    labelText = `−${qty(tick)}`;
                  } else {
                    y = flowZeroY + flowHalfHeight;
                    labelText = `−${qty(tick)}`;
                  }
                  return (
                    <g key={`ftick-${idx}`}>
                      <line
                        x1={svgPadLeft}
                        y1={y}
                        x2={flowSvgWidth - svgPadRight}
                        y2={y}
                        className={idx === 2 ? 'chart-zero-line' : 'chart-gridline'}
                      />
                      <text x={svgPadLeft - 8} y={y + 4} textAnchor="end" className="chart-axis-text">
                        {labelText}
                      </text>
                    </g>
                  );
                })}
                {report.flowTrend.map((point, idx) => {
                  const xCenter = svgPadLeft + idx * flowSlotWidth + flowSlotWidth / 2;
                  const barW = Math.min(26, Math.max(14, Math.floor(flowSlotWidth * 0.42)));
                  const hIn = (point.inboundTotal / flowMaxVal) * flowHalfHeight;
                  const hOut = (point.outboundTotal / flowMaxVal) * flowHalfHeight;
                  const inHref = buildReportHref(
                    state,
                    { metric: 'flow_in', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                    'chi-tiet-bao-cao',
                  );
                  const outHref = buildReportHref(
                    state,
                    { metric: 'flow_out', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                    'chi-tiet-bao-cao',
                  );
                  const isFocused = activeIndex === idx;
                  return (
                    <g
                      key={point.key}
                      className={`chart-slot${isFocused ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onFocus={() => setActiveIndex(idx)}
                    >
                      <rect
                        x={svgPadLeft + idx * flowSlotWidth + 2}
                        y={svgPadTop}
                        width={flowSlotWidth - 4}
                        height={flowHalfHeight * 2}
                        rx="6"
                        className="chart-slot-bg"
                      />
                      <g
                        tabIndex={0}
                        role="button"
                        aria-label={`${point.fullLabel} — Nhập vào: +${point.inboundTotal} ${flowUnitLabel}. Bấm để xem chi tiết nhập.`}
                        onClick={() => router.push(inHref)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            router.push(inHref);
                          }
                        }}
                      >
                        {point.inboundTotal > 0 && (
                          <>
                            <rect
                              x={xCenter - barW / 2}
                              y={flowZeroY - Math.max(3, hIn)}
                              width={barW}
                              height={Math.max(3, hIn)}
                              rx="3"
                              className="bar-flow-in"
                            />
                            <text
                              x={xCenter}
                              y={flowZeroY - Math.max(3, hIn) - 4}
                              textAnchor="middle"
                              className="chart-value-label"
                            >
                              +{qty(point.inboundTotal)}
                            </text>
                          </>
                        )}
                      </g>
                      <g
                        tabIndex={0}
                        role="button"
                        aria-label={`${point.fullLabel} — Xuất/Hủy: −${point.outboundTotal} ${flowUnitLabel}. Bấm để xem chi tiết xuất và hủy.`}
                        onClick={() => router.push(outHref)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            router.push(outHref);
                          }
                        }}
                      >
                        {point.outboundTotal > 0 && (
                          <>
                            <rect
                              x={xCenter - barW / 2}
                              y={flowZeroY}
                              width={barW}
                              height={Math.max(3, hOut)}
                              rx="3"
                              fill="url(#pattern-flow-out)"
                            />
                            <text
                              x={xCenter}
                              y={flowZeroY + Math.max(3, hOut) + 12}
                              textAnchor="middle"
                              className="chart-value-label"
                            >
                              −{qty(point.outboundTotal)}
                            </text>
                          </>
                        )}
                      </g>
                      <text x={xCenter} y={flowZeroY + flowHalfHeight + 24} textAnchor="middle" className="chart-axis-text">
                        {point.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {showTable && (
            <div className="chart-alt-table">
              {!isFlow ? (
                <table className="data-table stack-table">
                  <thead>
                    <tr>
                      <th scope="col">Nhóm thời gian</th>
                      <th scope="col">Bán sỉ</th>
                      <th scope="col">Đơn sàn</th>
                      <th scope="col">Tổng đơn</th>
                      <th scope="col"><span className="sr-only">Chi tiết</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.orderTrend.map(point => (
                      <tr key={point.key}>
                        <th scope="row">{point.fullLabel}</th>
                        <td data-label="Bán sỉ">{qty(point.wholesale)} đơn</td>
                        <td data-label="Đơn sàn">{qty(point.ecommerce)} đơn</td>
                        <td data-label="Tổng đơn"><strong>{qty(point.total)}</strong> đơn</td>
                        <td className="open-cell">
                          <Link
                            href={buildReportHref(
                              state,
                              {
                                metric: 'so',
                                drillFrom: point.from,
                                drillTo: point.to,
                                drillChannel: state.channel,
                                drillPage: 1,
                              },
                              'chi-tiet-bao-cao',
                            )}
                            className="text-link"
                          >
                            Xem đơn
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="data-table stack-table">
                  <thead>
                    <tr>
                      <th scope="col">Nhóm thời gian</th>
                      <th scope="col">Nhập mua</th>
                      <th scope="col">Hoàn tốt</th>
                      <th scope="col">Tổng vào</th>
                      <th scope="col">Xuất bán</th>
                      <th scope="col">Hủy kho</th>
                      <th scope="col">Tổng ra</th>
                      <th scope="col"><span className="sr-only">Chi tiết</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.flowTrend.map(point => (
                      <tr key={point.key}>
                        <th scope="row">{point.fullLabel}</th>
                        <td data-label="Nhập mua">{qty(point.stockIn)} {flowUnitLabel}</td>
                        <td data-label="Hoàn tốt">{qty(point.returnRestock)} {flowUnitLabel}</td>
                        <td data-label="Tổng vào"><strong className="positive">+{qty(point.inboundTotal)} {flowUnitLabel}</strong></td>
                        <td data-label="Xuất bán">{qty(point.shipOut)} {flowUnitLabel}</td>
                        <td data-label="Hủy kho">{qty(point.writeOff)} {flowUnitLabel}</td>
                        <td data-label="Tổng ra"><strong className="warning-text">−{qty(point.outboundTotal)} {flowUnitLabel}</strong></td>
                        <td className="open-cell">
                          <div className="inline-actions">
                            <Link
                              href={buildReportHref(
                                state,
                                { metric: 'flow_in', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                                'chi-tiet-bao-cao',
                              )}
                              className="text-link"
                            >
                              Vào
                            </Link>
                            <Link
                              href={buildReportHref(
                                state,
                                { metric: 'flow_out', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                                'chi-tiet-bao-cao',
                              )}
                              className="text-link"
                            >
                              Ra
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="panel share-card" aria-labelledby="channel-share-title">
        <div className="panel-head">
          <div>
            <h2 id="channel-share-title">Tỷ trọng giá trị hóa đơn theo kênh</h2>
            <p>Tính trên hóa đơn phát hành trong kỳ còn hiệu lực ở cuối kỳ (không phải tiền đã thu).</p>
          </div>
        </div>
        <div className="panel-body share-body">
          <div className="share-total">
            <span>Tổng giá trị hóa đơn còn hiệu lực</span>
            <strong>{currency(report.channelMix.totalValueVnd)}</strong>
          </div>

          {!hasInvoiceValue ? (
            <div className="share-empty" role="status">
              <strong>Chưa có giá trị hóa đơn trong kỳ</strong>
              <p>Chưa phát sinh hóa đơn còn hiệu lực ở cuối kỳ để tính tỷ trọng kênh.</p>
            </div>
          ) : (
            <>
              <div className="share-bar" aria-label={`Bán sỉ ${wholesalePct}%, Đơn sàn ${ecommercePct}%`}>
                {wholesalePct > 0 && (
                  <div className="share-seg share-wholesale" style={{ width: `${wholesalePct}%` }} />
                )}
                {ecommercePct > 0 && (
                  <div className="share-seg share-ecom" style={{ width: `${ecommercePct}%` }} />
                )}
              </div>

              <div className="share-rows">
                {state.channel !== 'ECOMMERCE' && <Link
                  href={buildReportHref(
                    state,
                    { metric: 'invoice', drillChannel: 'WHOLESALE', drillFrom: undefined, drillTo: undefined, drillPage: 1 },
                    'chi-tiet-bao-cao',
                  )}
                  className="share-row"
                >
                  <div className="share-row-head">
                    <span className="legend-item">
                      <span className="legend-swatch swatch-wholesale" aria-hidden="true" />
                      <strong>Bán sỉ</strong>
                    </span>
                    <span className="share-pct">{wholesalePct.toFixed(1)}%</span>
                  </div>
                  <div className="share-row-meta">
                    <strong>{currency(report.channelMix.wholesaleValueVnd)}</strong>
                    <span>{qty(report.channelMix.wholesaleCount)} hóa đơn</span>
                  </div>
                </Link>}

                {state.channel !== 'WHOLESALE' && <Link
                  href={buildReportHref(
                    state,
                    { metric: 'invoice', drillChannel: 'ECOMMERCE', drillFrom: undefined, drillTo: undefined, drillPage: 1 },
                    'chi-tiet-bao-cao',
                  )}
                  className="share-row"
                >
                  <div className="share-row-head">
                    <span className="legend-item">
                      <span className="legend-swatch swatch-ecom" aria-hidden="true" />
                      <strong>Đơn sàn</strong>
                    </span>
                    <span className="share-pct">{ecommercePct.toFixed(1)}%</span>
                  </div>
                  <div className="share-row-meta">
                    <strong>{currency(report.channelMix.ecommerceValueVnd)}</strong>
                    <span>{qty(report.channelMix.ecommerceCount)} hóa đơn</span>
                  </div>
                </Link>}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
