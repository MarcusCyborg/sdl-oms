'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { qty, unitLabel } from '@/lib/format';
import type { ExecutiveReportData } from '@/lib/reporting/queries';
import {
  axisCaptionForGrain,
  computeAxisLayout,
  niceChartMax,
  useContainerWidth,
} from './chart-utils';
import { buildReportHref, type ReportUrlState } from './url';

export function InventoryFlowChart({
  report,
  state,
}: {
  report: ExecutiveReportData;
  state: ReportUrlState;
}) {
  const router = useRouter();
  const scrollRef = useRef<HTMLDivElement>(null);
  const containerWidth = useContainerWidth(scrollRef, 640);
  const [isPending, startTransition] = useTransition();
  const [showTable, setShowTable] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [optimisticSku, setOptimisticSku] = useState(report.flowScope.selectedSku);

  useEffect(() => {
    setOptimisticSku(report.flowScope.selectedSku);
  }, [report.flowScope.selectedSku]);

  const flowUnitLabel = unitLabel(report.flowScope.selectedUnit);

  const navigateInPlace = (href: string) => {
    startTransition(() => {
      router.replace(href, { scroll: false });
    });
  };

  const flowTotals = useMemo(() => {
    let inbound = 0;
    let outbound = 0;
    for (const p of report.flowTrend) {
      inbound += p.inboundTotal;
      outbound += p.outboundTotal;
    }
    return { inbound, outbound };
  }, [report.flowTrend]);

  const activeBucketFlow =
    activeIndex !== null && report.flowTrend[activeIndex]
      ? report.flowTrend[activeIndex]
      : report.flowTrend[report.flowTrend.length - 1] ?? null;

  const maxLabelChars = useMemo(
    () => Math.max(5, ...report.flowTrend.map(p => p.label.length)),
    [report.flowTrend],
  );

  const svgPadLeft = 48;
  const svgPadRight = 24;
  const svgPadTop = 20;
  const svgPadBottom = 46;
  const flowHalfHeight = 104;

  const { svgWidth, slotWidth, labelStep, showInlineTotals, needsScroll } = computeAxisLayout({
    containerWidth,
    pointCount: report.flowTrend.length,
    maxLabelChars,
    padLeft: svgPadLeft,
    padRight: svgPadRight,
    minSlotWidth: 24,
  });

  const flowZeroY = svgPadTop + flowHalfHeight;
  const flowSvgHeight = svgPadTop + flowHalfHeight * 2 + svgPadBottom;
  const flowMaxVal = niceChartMax(
    Math.max(1, ...report.flowTrend.map(p => Math.max(p.inboundTotal, p.outboundTotal))),
  );
  const flowTicks = [flowMaxVal, Math.round(flowMaxVal / 2), 0, Math.round(flowMaxVal / 2), flowMaxVal];

  const selectedSkuInfo = useMemo(
    () => report.flowScope.skus.find(s => s.sku === report.flowScope.selectedSku) ?? null,
    [report.flowScope.skus, report.flowScope.selectedSku],
  );

  return (
    <section className="panel chart-card" aria-labelledby="flow-chart-title">
      <div className="panel-head">
        <div>
          <h2 id="flow-chart-title">Luồng nhập – xuất kho (ON_HAND)</h2>
          <p>Theo dõi biến động nhập vào và xuất/hủy ra theo từng ĐVT cơ sở hoặc một SKU; không cộng gộp khác ĐVT.</p>
        </div>
      </div>

      <div className="flow-scope-bar" data-flow-controls="true" aria-busy={isPending}>
        <div className="flow-scope-units" role="group" aria-label="Chọn đơn vị cơ sở cho biểu đồ luồng kho">
          <span className="control-label">ĐVT cơ sở:</span>
          {report.flowScope.units.map(u => {
            const active = !optimisticSku && report.flowScope.selectedUnit === u.base_unit;
            const href = buildReportHref(state, {
              tab: 'luong-kho',
              flowUnit: u.base_unit,
              flowSku: '',
            });
            return (
              <Link
                key={u.base_unit}
                href={href}
                replace
                scroll={false}
                onClick={e => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  setOptimisticSku('');
                  navigateInPlace(href);
                }}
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
            value={optimisticSku}
            onChange={e => {
              const nextSku = e.currentTarget.value;
              setOptimisticSku(nextSku);
              const href = buildReportHref(state, {
                tab: 'luong-kho',
                flowSku: nextSku,
                flowUnit: nextSku ? '' : report.flowScope.selectedUnit,
              });
              navigateInPlace(href);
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

      <div className={`chart-body flow-chart-body${isPending ? ' is-pending' : ''}`}>
        <div className="flow-scope-status">
          <span>
            Phạm vi đang xem:{' '}
            <strong>
              {selectedSkuInfo
                ? `SKU ${selectedSkuInfo.sku} (${selectedSkuInfo.name} · ${flowUnitLabel})`
                : `Tất cả SKU tính theo ${flowUnitLabel}`}
            </strong>
          </span>
          {isPending && <span className="secondary">Đang cập nhật số liệu…</span>}
        </div>

        <div className="chart-legend-row">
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

          <button
            type="button"
            className="btn btn-secondary chart-table-toggle"
            aria-expanded={showTable}
            onClick={() => setShowTable(prev => !prev)}
          >
            {showTable ? 'Ẩn bảng số liệu' : 'Xem bảng số liệu'}
          </button>
        </div>

        {activeBucketFlow && (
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
                    tab: 'chung-tu',
                    metric: 'flow_in',
                    drillFrom: activeBucketFlow.from,
                    drillTo: activeBucketFlow.to,
                    drillPage: 1,
                  },
                  'chi-tiet-bao-cao',
                )}
                className="text-link"
              >
                Xem chứng từ nhập
              </Link>
              <Link
                href={buildReportHref(
                  state,
                  {
                    tab: 'chung-tu',
                    metric: 'flow_out',
                    drillFrom: activeBucketFlow.from,
                    drillTo: activeBucketFlow.to,
                    drillPage: 1,
                  },
                  'chi-tiet-bao-cao',
                )}
                className="text-link"
              >
                Xem chứng từ xuất/hủy
              </Link>
            </span>
          </div>
        )}

        <div className="chart-scroll" ref={scrollRef}>
          <svg
            className="chart-svg"
            style={needsScroll ? { minWidth: svgWidth } : undefined}
            viewBox={`0 0 ${svgWidth} ${flowSvgHeight}`}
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
                    x2={svgWidth - svgPadRight}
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
              const xCenter = svgPadLeft + idx * slotWidth + slotWidth / 2;
              const barW = Math.min(26, Math.max(10, Math.floor(slotWidth * 0.42)));
              const hIn = (point.inboundTotal / flowMaxVal) * flowHalfHeight;
              const hOut = (point.outboundTotal / flowMaxVal) * flowHalfHeight;
              const inHref = buildReportHref(
                state,
                { tab: 'chung-tu', metric: 'flow_in', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                'chi-tiet-bao-cao',
              );
              const outHref = buildReportHref(
                state,
                { tab: 'chung-tu', metric: 'flow_out', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                'chi-tiet-bao-cao',
              );
              const isFocused = activeIndex === idx;
              const axisBottomY = flowZeroY + flowHalfHeight;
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
                    height={flowHalfHeight * 2}
                    rx="6"
                    className="chart-slot-bg"
                    tabIndex={point.inboundTotal === 0 && point.outboundTotal === 0 ? 0 : undefined}
                    role={point.inboundTotal === 0 && point.outboundTotal === 0 ? 'button' : undefined}
                    aria-label={
                      point.inboundTotal === 0 && point.outboundTotal === 0
                        ? `${point.fullLabel} · Không có biến động ON_HAND`
                        : undefined
                    }
                  />
                  {point.inboundTotal > 0 && (
                    <Link
                      href={inHref}
                      aria-label={`${point.fullLabel} — Nhập vào: +${point.inboundTotal} ${flowUnitLabel}. Bấm để xem chứng từ nhập.`}
                    >
                      <rect
                        x={xCenter - barW / 2}
                        y={flowZeroY - Math.max(3, hIn)}
                        width={barW}
                        height={Math.max(3, hIn)}
                        rx="3"
                        className="bar-flow-in"
                      />
                      {showInlineTotals && (
                        <text
                          x={xCenter}
                          y={flowZeroY - Math.max(3, hIn) - 4}
                          textAnchor="middle"
                          className="chart-value-label"
                        >
                          +{qty(point.inboundTotal)}
                        </text>
                      )}
                    </Link>
                  )}
                  {point.outboundTotal > 0 && (
                    <Link
                      href={outHref}
                      aria-label={`${point.fullLabel} — Xuất/Hủy: −${point.outboundTotal} ${flowUnitLabel}. Bấm để xem chứng từ xuất và hủy.`}
                    >
                      <rect
                        x={xCenter - barW / 2}
                        y={flowZeroY}
                        width={barW}
                        height={Math.max(3, hOut)}
                        rx="3"
                        fill="url(#pattern-flow-out)"
                      />
                      {showInlineTotals && (
                        <text
                          x={xCenter}
                          y={flowZeroY + Math.max(3, hOut) + 12}
                          textAnchor="middle"
                          className="chart-value-label"
                        >
                          −{qty(point.outboundTotal)}
                        </text>
                      )}
                    </Link>
                  )}
                  <line x1={xCenter} y1={axisBottomY} x2={xCenter} y2={axisBottomY + 4} className="chart-tick-mark" />
                  {showLabel && (
                    <text x={xCenter} y={axisBottomY + 18} textAnchor="middle" className="chart-axis-text" data-axis="x">
                      {point.label}
                    </text>
                  )}
                </g>
              );
            })}
            <text
              x={svgPadLeft + (svgWidth - svgPadLeft - svgPadRight) / 2}
              y={flowSvgHeight - 6}
              textAnchor="middle"
              className="chart-axis-caption"
            >
              {axisCaptionForGrain(state.grain)}
            </text>
          </svg>
        </div>

        {showTable && (
          <div className="chart-alt-table table-scroll">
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
                            { tab: 'chung-tu', metric: 'flow_in', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
                            'chi-tiet-bao-cao',
                          )}
                          className="text-link"
                        >
                          Vào
                        </Link>
                        <Link
                          href={buildReportHref(
                            state,
                            { tab: 'chung-tu', metric: 'flow_out', drillFrom: point.from, drillTo: point.to, drillPage: 1 },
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
          </div>
        )}
      </div>
    </section>
  );
}
