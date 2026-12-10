import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { channelLabel, currency, formatSharePct, qty } from '@/lib/format';
import type { ExecutiveReportData } from '@/lib/reporting/queries';
import { buildReportHref, type ReportUrlState } from './url';

export function ChannelMixCard({
  report,
  state,
}: {
  report: ExecutiveReportData;
  state: ReportUrlState;
}) {
  const totalInvoiceNum = Number(report.channelMix.totalValueVnd);
  const hasInvoiceValue = Number.isFinite(totalInvoiceNum) && totalInvoiceNum > 0;
  const wholesalePct = report.channelMix.wholesaleSharePct ?? 0;
  const ecommercePct = report.channelMix.ecommerceSharePct ?? 0;
  const singleChannel = state.channel === 'WHOLESALE' || state.channel === 'ECOMMERCE' ? state.channel : '';

  const allInvoicesHref = buildReportHref(
    state,
    {
      tab: 'chung-tu',
      metric: 'invoice',
      drillChannel: singleChannel || undefined,
      drillFrom: undefined,
      drillTo: undefined,
      drillPage: 1,
    },
    'chi-tiet-bao-cao',
  );

  return (
    <section className="panel share-card" aria-labelledby="channel-share-title">
      <div className="panel-head">
        <div>
          <h2 id="channel-share-title">Tỷ trọng giá trị hóa đơn theo kênh</h2>
          <p>Hóa đơn phát hành trong kỳ còn hiệu lực ở cuối kỳ; không phải tiền đã thu.</p>
        </div>
      </div>

      <div className="panel-body share-body">
        <Link href={allInvoicesHref} className="share-total-link" data-kpi-id="dash-invoice-value">
          <div className="share-total-top">
            <span>
              {singleChannel
                ? `Hóa đơn còn hiệu lực · ${channelLabel(singleChannel)}`
                : 'Tổng giá trị hóa đơn còn hiệu lực'}
            </span>
            <span className="share-total-cta">
              Xem hóa đơn <ArrowRight size={13} aria-hidden="true" />
            </span>
          </div>
          <strong>{currency(report.channelMix.totalValueVnd)}</strong>
          <small>
            {qty(report.kpis.invoiceCount)} hóa đơn còn hiệu lực · {qty(report.kpis.invoiceVoidedInPeriodCount)} đã void trong kỳ
          </small>
        </Link>

        {!hasInvoiceValue ? (
          <div className="share-empty" role="status">
            <strong>Chưa có giá trị hóa đơn trong kỳ</strong>
            <p>
              {singleChannel
                ? `Không có hóa đơn còn hiệu lực thuộc kênh ${channelLabel(singleChannel)} trong kỳ đã chọn.`
                : 'Chưa phát sinh hóa đơn còn hiệu lực ở cuối kỳ để tính tỷ trọng kênh.'}
            </p>
          </div>
        ) : singleChannel ? (
          <div className="share-single-scope">
            <p className="share-scope-note">
              Đang lọc riêng kênh <strong>{channelLabel(singleChannel)}</strong> ({report.period.label}) — không hiển thị so sánh hai kênh.
            </p>
            <div className="share-rows">
              <Link
                href={buildReportHref(
                  state,
                  {
                    tab: 'chung-tu',
                    metric: 'invoice',
                    drillChannel: singleChannel,
                    drillFrom: undefined,
                    drillTo: undefined,
                    drillPage: 1,
                  },
                  'chi-tiet-bao-cao',
                )}
                className="share-row"
              >
                <div className="share-row-head">
                  <span className="legend-item">
                    <span
                      className={`legend-swatch ${singleChannel === 'WHOLESALE' ? 'swatch-wholesale' : 'swatch-ecom'}`}
                      aria-hidden="true"
                    />
                    <strong>{channelLabel(singleChannel)}</strong>
                  </span>
                  <span className="share-pct">Trong phạm vi lọc</span>
                </div>
                <div className="share-row-meta">
                  <strong>
                    {currency(
                      singleChannel === 'WHOLESALE'
                        ? report.channelMix.wholesaleValueVnd
                        : report.channelMix.ecommerceValueVnd,
                    )}
                  </strong>
                  <span>
                    {qty(
                      singleChannel === 'WHOLESALE'
                        ? report.channelMix.wholesaleCount
                        : report.channelMix.ecommerceCount,
                    )}{' '}
                    hóa đơn
                  </span>
                </div>
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div
              className="share-bar"
              aria-label={`Bán sỉ ${formatSharePct(wholesalePct)}, Đơn sàn ${formatSharePct(ecommercePct)}`}
            >
              {wholesalePct > 0 && (
                <div className="share-seg share-wholesale" style={{ width: `${wholesalePct}%` }} />
              )}
              {ecommercePct > 0 && (
                <div className="share-seg share-ecom" style={{ width: `${ecommercePct}%` }} />
              )}
            </div>

            <div className="share-rows">
              <Link
                href={buildReportHref(
                  state,
                  {
                    tab: 'chung-tu',
                    metric: 'invoice',
                    drillChannel: 'WHOLESALE',
                    drillFrom: undefined,
                    drillTo: undefined,
                    drillPage: 1,
                  },
                  'chi-tiet-bao-cao',
                )}
                className="share-row"
                data-kpi-id="dash-invoice-wholesale"
              >
                <div className="share-row-head">
                  <span className="legend-item">
                    <span className="legend-swatch swatch-wholesale" aria-hidden="true" />
                    <strong>Bán sỉ</strong>
                  </span>
                  <span className="share-pct">{formatSharePct(wholesalePct)}</span>
                </div>
                <div className="share-row-meta">
                  <strong>{currency(report.channelMix.wholesaleValueVnd)}</strong>
                  <span>{qty(report.channelMix.wholesaleCount)} hóa đơn</span>
                </div>
              </Link>

              <Link
                href={buildReportHref(
                  state,
                  {
                    tab: 'chung-tu',
                    metric: 'invoice',
                    drillChannel: 'ECOMMERCE',
                    drillFrom: undefined,
                    drillTo: undefined,
                    drillPage: 1,
                  },
                  'chi-tiet-bao-cao',
                )}
                className="share-row"
                data-kpi-id="dash-invoice-ecommerce"
              >
                <div className="share-row-head">
                  <span className="legend-item">
                    <span className="legend-swatch swatch-ecom" aria-hidden="true" />
                    <strong>Đơn sàn</strong>
                  </span>
                  <span className="share-pct">{formatSharePct(ecommercePct)}</span>
                </div>
                <div className="share-row-meta">
                  <strong>{currency(report.channelMix.ecommerceValueVnd)}</strong>
                  <span>{qty(report.channelMix.ecommerceCount)} hóa đơn</span>
                </div>
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
