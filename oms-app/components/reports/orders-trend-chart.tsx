'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { qty } from '@/lib/format';
import type { OrderTrendPoint } from '@/lib/reporting/queries';
import {
  axisCaptionForGrain,
  bucketDrillActionLabel,
  computeAxisLayout,
  niceChartMax,
  useContainerWidth,
} from './chart-utils';
import { buildReportHref, type ReportUrlState } from './url';

export { niceChartMax } from './chart-utils';

export function OrdersTrendChart({
  orderTrend,
  state,
  title = 'Số đơn bán theo kênh',
  subtitle = 'Đếm số đơn bán theo ngày lập (giờ VN). Bấm vào cột hoặc chọn tuần để mở danh sách chứng từ.',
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const containerWidth = useContainerWidth(scrollRef, 640);
  const [showTable, setShowTable] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const buildDrillHref = (overrides: {
    drillFrom?: string;
    drillTo?: string;
    drillChannel?: ReportUrlState['channel'];
  }) =>
    buildReportHref(
      state,
      {
        tab: 'chung-tu',
        metric: 'so',
        drillFrom: overrides.drillFrom,
        drillTo: overrides.drillTo,
        drillChannel: overrides.drillChannel,
        drillPage: 1,
      },
      'chi-tiet-bao-cao',
    );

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

  const maxLabelChars = useMemo(
    () => Math.max(5, ...orderTrend.map(p => p.label.length)),
    [orderTrend],
  );

  const svgPadLeft = 44;
  const svgPadRight = 24;
  const svgPadTop = 26;
  const svgPadBottom = 46;
  const orderPlotHeight = 196;

  const { svgWidth, slotWidth, labelStep, showInlineTotals, needsScroll } = computeAxisLayout({
    containerWidth,
    pointCount: orderTrend.length,
    maxLabelChars,
    padLeft: svgPadLeft,
    padRight: svgPadRight,
    minSlotWidth: 26,
  });

  const orderSvgHeight = svgPadTop + orderPlotHeight + svgPadBottom;
  const orderMaxVal = niceChartMax(
    Math.max(1, ...orderTrend.map(p => (state.channel ? p.total : Math.max(p.wholesale, p.ecommerce)))),
  );
  const orderTicks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(orderMaxVal * f));
  const singleChannelMode = state.channel === 'WHOLESALE' || state.channel === 'ECOMMERCE';
  const showInline = showInlineTotals && orderTrend.every(p => p.total < 100 || slotWidth >= 56);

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
            {state.channel !== 'ECOMMERCE' && (
              <span className="legend-item">
                <span className="legend-swatch swatch-wholesale" aria-hidden="true" />
                Bán sỉ: <strong>{qty(orderTotals.wholesale)}</strong> đơn
              </span>
            )}
            {state.channel !== 'WHOLESALE' && (
              <span className="legend-item">
                <span className="legend-swatch swatch-ecom" aria-hidden="true" />
                Đơn sàn: <strong>{qty(orderTotals.ecommerce)}</strong> đơn
              </span>
            )}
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
              Không phát sinh đơn bán nào khớp khoảng ngày và bộ lọc kênh hiện tại. Vẫn có thể mở bảng số liệu để kiểm tra từng mốc thời gian.
            </p>
          </div>
        ) : (
          <>
            {activeBucketOrder && (
              <div className="chart-readout" aria-live="polite">
                <span>
                  <strong>{activeBucketOrder.fullLabel}</strong>
                  {' · '}
                  Tổng: <strong>{qty(activeBucketOrder.total)}</strong> đơn
                  {!singleChannelMode && (
                    <>
                      {' '}
                      (Bán sỉ: <strong>{qty(activeBucketOrder.wholesale)}</strong> · Đơn sàn:{' '}
                      <strong>{qty(activeBucketOrder.ecommerce)}</strong>)
                    </>
                  )}
                </span>
                <Link
                  href={buildDrillHref({
                    drillFrom: activeBucketOrder.from,
                    drillTo: activeBucketOrder.to,
                    drillChannel: state.channel,
                  })}
                  className="text-link"
                >
                  {bucketDrillActionLabel(state.grain)}
                </Link>
              </div>
            )}

            <div className="chart-scroll" ref={scrollRef}>
              <svg
                className="chart-svg"
                style={needsScroll ? { minWidth: svgWidth } : undefined}
                viewBox={`0 0 ${svgWidth} ${orderSvgHeight}`}
                role="group"
                aria-label="Biểu đồ cột số đơn bán theo kênh và thời gian"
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
                      <line x1={svgPadLeft} y1={y} x2={svgWidth - svgPadRight} y2={y} className="chart-gridline" />
                      <text x={svgPadLeft - 8} y={y + 4} textAnchor="end" className="chart-axis-text">
                        {qty(tick)}
                      </text>
                    </g>
                  );
                })}
                {orderTrend.map((point, idx) => {
                  const xCenter = svgPadLeft + idx * slotWidth + slotWidth / 2;
                  const baseY = svgPadTop + orderPlotHeight;
                  const gap = 3;
                  const barW = singleChannelMode
                    ? Math.min(24, Math.max(10, Math.floor(slotWidth * 0.45)))
                    : Math.min(18, Math.max(7, Math.floor((slotWidth - 10) * 0.4)));
                  const hW = (point.wholesale / orderMaxVal) * orderPlotHeight;
                  const hE = (point.ecommerce / orderMaxVal) * orderPlotHeight;
                  const topBarY = singleChannelMode
                    ? baseY - Math.max(3, (point.total / orderMaxVal) * orderPlotHeight)
                    : baseY - Math.max(point.wholesale > 0 ? Math.max(3, hW) : 0, point.ecommerce > 0 ? Math.max(3, hE) : 0);
                  const barHref = (ch: 'WHOLESALE' | 'ECOMMERCE') =>
                    buildDrillHref({
                      drillFrom: point.from,
                      drillTo: point.to,
                      drillChannel: ch,
                    });
                  const isFocused = activeIndex === idx;
                  const estHalf = (point.label.length * 7.2) / 2;
                  const showLabel =
                    idx % labelStep === 0 &&
                    xCenter - estHalf >= svgPadLeft - 4 &&
                    xCenter + estHalf <= svgWidth - 2;

                  return (
                    <g
                      key={point.key}
                      className={`chart-slot${isFocused ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onFocus={() => setActiveIndex(idx)}
                      onClick={() => setActiveIndex(idx)}
                    >
                      <rect
                        x={svgPadLeft + idx * slotWidth + 1}
                        y={svgPadTop}
                        width={Math.max(4, slotWidth - 2)}
                        height={orderPlotHeight}
                        rx="6"
                        className="chart-slot-bg"
                        tabIndex={point.total === 0 ? 0 : undefined}
                        role={point.total === 0 ? 'button' : undefined}
                        aria-label={
                          point.total === 0
                            ? `${point.fullLabel} · Tổng: 0 đơn`
                            : undefined
                        }
                        onKeyDown={e => {
                          if (point.total === 0 && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            setActiveIndex(idx);
                          }
                        }}
                      />

                      {singleChannelMode ? (
                        point.total > 0 && (
                          <Link
                            href={barHref(state.channel as 'WHOLESALE' | 'ECOMMERCE')}
                            aria-label={`${point.fullLabel} · ${state.channel === 'WHOLESALE' ? 'Bán sỉ' : 'Đơn sàn'}: ${point.total} đơn`}
                          >
                            <rect
                              x={xCenter - barW / 2}
                              y={baseY - Math.max(3, (point.total / orderMaxVal) * orderPlotHeight)}
                              width={barW}
                              height={Math.max(3, (point.total / orderMaxVal) * orderPlotHeight)}
                              rx="3"
                              className={state.channel === 'WHOLESALE' ? 'bar-wholesale' : undefined}
                              fill={state.channel === 'ECOMMERCE' ? 'url(#pattern-ecom)' : undefined}
                            />
                          </Link>
                        )
                      ) : (
                        <>
                          {point.wholesale > 0 && (
                            <Link
                              href={barHref('WHOLESALE')}
                              aria-label={`${point.fullLabel} · Bán sỉ: ${point.wholesale} đơn, Tổng tuần: ${point.total} đơn`}
                            >
                              <rect
                                x={xCenter - barW - gap / 2}
                                y={baseY - Math.max(3, hW)}
                                width={barW}
                                height={Math.max(3, hW)}
                                rx="3"
                                className="bar-wholesale"
                              />
                            </Link>
                          )}
                          {point.ecommerce > 0 && (
                            <Link
                              href={barHref('ECOMMERCE')}
                              aria-label={`${point.fullLabel} · Đơn sàn: ${point.ecommerce} đơn, Tổng tuần: ${point.total} đơn`}
                            >
                              <rect
                                x={xCenter + gap / 2}
                                y={baseY - Math.max(3, hE)}
                                width={barW}
                                height={Math.max(3, hE)}
                                rx="3"
                                fill="url(#pattern-ecom)"
                              />
                            </Link>
                          )}
                        </>
                      )}

                      {point.total > 0 && showInline && (
                        <text
                          x={xCenter}
                          y={Math.max(13, topBarY - 6)}
                          textAnchor="middle"
                          className="chart-total-label"
                        >
                          {singleChannelMode ? qty(point.total) : `Tổng ${qty(point.total)}`}
                        </text>
                      )}

                      <line x1={xCenter} y1={baseY} x2={xCenter} y2={baseY + 4} className="chart-tick-mark" />
                      {showLabel && (
                        <text x={xCenter} y={baseY + 18} textAnchor="middle" className="chart-axis-text" data-axis="x">
                          {point.label}
                        </text>
                      )}
                    </g>
                  );
                })}
                <text
                  x={svgPadLeft + (svgWidth - svgPadLeft - svgPadRight) / 2}
                  y={orderSvgHeight - 6}
                  textAnchor="middle"
                  className="chart-axis-caption"
                >
                  {axisCaptionForGrain(state.grain)}
                </text>
              </svg>
            </div>
          </>
        )}

        {showTable && (
          <div className="chart-alt-table table-scroll">
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Nhóm thời gian</th>
                  {state.channel !== 'ECOMMERCE' && <th scope="col">Bán sỉ</th>}
                  {state.channel !== 'WHOLESALE' && <th scope="col">Đơn sàn</th>}
                  <th scope="col">Tổng đơn</th>
                  <th scope="col"><span className="sr-only">Chi tiết</span></th>
                </tr>
              </thead>
              <tbody>
                {orderTrend.map(point => (
                  <tr key={point.key}>
                    <th scope="row">{point.fullLabel}</th>
                    {state.channel !== 'ECOMMERCE' && <td data-label="Bán sỉ">{qty(point.wholesale)} đơn</td>}
                    {state.channel !== 'WHOLESALE' && <td data-label="Đơn sàn">{qty(point.ecommerce)} đơn</td>}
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
                        {bucketDrillActionLabel(state.grain)}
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
