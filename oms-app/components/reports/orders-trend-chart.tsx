'use client';

import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { qty } from '@/lib/format';
import type { OrderTrendPoint } from '@/lib/reporting/queries';
import { buildReportHref, type ReportUrlState } from './url';

export function niceChartMax(value: number): number {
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

export function OrdersTrendChart({
  orderTrend,
  state,
  title = 'Xu hướng đơn bán theo kênh (Sỉ / Sàn)',
  subtitle = 'Đếm số đơn bán theo ngày lập. Bấm vào cột bất kỳ để xem danh sách đơn trong khoảng thời gian đó.',
  headerAction,
  headingId = 'trend-chart-title',
}: {
  orderTrend: OrderTrendPoint[];
  state: ReportUrlState;
  title?: string;
  subtitle?: string;
  headerAction?: ReactNode;
  headingId?: string;
}) {
  const buildDrillHref = (overrides: {
    drillFrom?: string;
    drillTo?: string;
    drillChannel?: ReportUrlState['channel'];
  }) =>
    buildReportHref(
      state,
      {
        metric: 'so',
        drillFrom: overrides.drillFrom,
        drillTo: overrides.drillTo,
        drillChannel: overrides.drillChannel,
        drillPage: 1,
      },
      'chi-tiet-bao-cao',
    );
  const [showTable, setShowTable] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const orderTotals = useMemo(() => {
    let w = 0;
    let e = 0;
    for (const p of orderTrend) {
      w += p.wholesale;
      e += p.ecommerce;
    }
    return { wholesale: w, ecommerce: e, total: w + e };
  }, [orderTrend]);

  const activeBucketOrder =
    activeIndex !== null && orderTrend[activeIndex]
      ? orderTrend[activeIndex]
      : orderTrend[orderTrend.length - 1] ?? null;

  const orderCount = Math.max(1, orderTrend.length);
  const slotWidth = Math.max(46, Math.min(78, Math.floor(660 / orderCount)));
  const svgPadLeft = 46;
  const svgPadRight = 16;
  const svgPadTop = 18;
  const svgPadBottom = 40;
  const orderPlotHeight = 200;
  const orderSvgWidth = Math.max(460, svgPadLeft + svgPadRight + orderCount * slotWidth);
  const orderSvgHeight = svgPadTop + orderPlotHeight + svgPadBottom;
  const orderMaxVal = niceChartMax(
    Math.max(1, ...orderTrend.map(p => Math.max(p.wholesale, p.ecommerce))),
  );
  const orderTicks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(orderMaxVal * f));

  return (
    <section className="panel chart-card" aria-labelledby={headingId}>
      <div className="panel-head">
        <div>
          <h2 id={headingId}>{title}</h2>
          <p>{subtitle}</p>
        </div>
        {headerAction}
      </div>

      <div className="chart-body">
        <div className="chart-legend-row">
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

          <button
            type="button"
            className="btn btn-secondary chart-table-toggle"
            aria-expanded={showTable}
            onClick={() => setShowTable(prev => !prev)}
          >
            {showTable ? 'Ẩn bảng số liệu' : 'Xem bảng số liệu'}
          </button>
        </div>

        {orderTotals.total === 0 ? (
          <div className="share-empty" role="status">
            <strong>Không có giao dịch đơn bán trong kỳ đã chọn</strong>
            <p>
              Không phát sinh đơn bán nào khớp khoảng ngày và bộ lọc kênh hiện tại. Vẫn có thể mở bảng số liệu để kiểm tra các nhóm thời gian.
            </p>
          </div>
        ) : (
          <>
            {activeBucketOrder && (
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
                  href={buildDrillHref({
                    drillFrom: activeBucketOrder.from,
                    drillTo: activeBucketOrder.to,
                    drillChannel: state.channel,
                  })}
                  className="text-link"
                >
                  Mở danh sách đơn kỳ này
                </Link>
              </div>
            )}

            <div className="chart-scroll">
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
                {orderTrend.map((point, idx) => {
                  const xCenter = svgPadLeft + idx * slotWidth + slotWidth / 2;
                  const barW = Math.min(20, Math.max(10, Math.floor(slotWidth * 0.28)));
                  const gap = 4;
                  const hW = (point.wholesale / orderMaxVal) * orderPlotHeight;
                  const hE = (point.ecommerce / orderMaxVal) * orderPlotHeight;
                  const baseY = svgPadTop + orderPlotHeight;
                  const barHref = (channel: 'WHOLESALE' | 'ECOMMERCE') =>
                    buildDrillHref({
                      drillFrom: point.from,
                      drillTo: point.to,
                      drillChannel: channel,
                    });
                  const isFocused = activeIndex === idx;
                  return (
                    <g
                      key={point.key}
                      className={`chart-slot${isFocused ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onFocus={() => setActiveIndex(idx)}
                    >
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
            </div>
          </>
        )}

        {showTable && (
          <div className="chart-alt-table">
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
                {orderTrend.map(point => (
                  <tr key={point.key}>
                    <th scope="row">{point.fullLabel}</th>
                    <td data-label="Bán sỉ">{qty(point.wholesale)} đơn</td>
                    <td data-label="Đơn sàn">{qty(point.ecommerce)} đơn</td>
                    <td data-label="Tổng đơn"><strong>{qty(point.total)}</strong> đơn</td>
                    <td className="open-cell">
                      <Link
                        href={buildDrillHref({
                          drillFrom: point.from,
                          drillTo: point.to,
                          drillChannel: state.channel,
                        })}
                        className="text-link"
                      >
                        Xem đơn
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
