import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Empty, Panel, Status } from '@/components/ui';
import {
  channelLabel,
  currency,
  damageLabels,
  damageUrl,
  dateTime,
  invoiceLabels,
  invoiceUrl,
  movementLabels,
  orderLabels,
  orderUrl,
  poUrl,
  qty,
  receiptUrl,
  returnUrl,
  shipmentUrl,
  signed,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { formatVnDate } from '@/lib/reporting/period';
import type { ReportDrilldownMetric, ReportDrilldownResult } from '@/lib/reporting/queries';
import { buildReportHref, type ReportUrlState } from './url';

const METRIC_META: Record<ReportDrilldownMetric, { title: string; basis: string }> = {
  so: { title: 'Danh sách đơn bán mới', basis: 'Theo thời điểm lập đơn (created_at, giờ VN)' },
  invoice: {
    title: 'Danh sách hóa đơn còn hiệu lực cuối kỳ',
    basis: 'Theo ngày phát hành (issued_at) và chưa bị hủy trước mốc kết thúc kỳ',
  },
  gr: { title: 'Danh sách phiếu nhập thực nhận (GR)', basis: 'Theo thời điểm nhận kho (received_at, giờ VN)' },
  shp: { title: 'Danh sách phiếu xuất đã bàn giao (SHP)', basis: 'Theo thời điểm bàn giao (dispatched_at, giờ VN)' },
  returns: { title: 'Danh sách phiếu trả hàng trong kỳ', basis: 'Theo ngày lập phiếu trả (created_at, giờ VN)' },
  damage: { title: 'Danh sách hồ sơ hỏng kho trong kỳ', basis: 'Theo ngày ghi nhận cách ly (created_at, giờ VN)' },
  flow_in: { title: 'Bút toán nhập kho (ON_HAND)', basis: 'Theo thời điểm ghi sổ STOCK_IN / RETURN_RESTOCK' },
  flow_out: { title: 'Bút toán xuất / hủy kho (ON_HAND)', basis: 'Theo thời điểm ghi sổ SHIP_OUT / WRITE_OFF' },
};

export function DrilldownPanel({
  drilldown,
  state,
  flowScopeLabel,
}: {
  drilldown: ReportDrilldownResult;
  state: ReportUrlState;
  flowScopeLabel?: string;
}) {
  const meta = METRIC_META[drilldown.metric];
  const totalPages = Math.max(1, Math.ceil(drilldown.total / drilldown.pageSize));
  const activeChannel =
    drilldown.metric === 'so' || drilldown.metric === 'invoice'
      ? state.drillChannel || state.channel || ''
      : '';
  const isDateSubset =
    drilldown.effectiveFrom !== state.from || drilldown.effectiveTo !== state.to;
  const isFlowMetric = drilldown.metric === 'flow_in' || drilldown.metric === 'flow_out';

  const channelSuffix = !activeChannel ? '' : ` · Kênh: ${channelLabel(activeChannel)}`;

  return (
    <div id="chi-tiet-bao-cao" className="anchor-target">
      <Panel
        title={`${meta.title} (${qty(drilldown.total)} bản ghi)`}
        intro={`Khoảng lọc: ${formatVnDate(drilldown.effectiveFrom)} – ${formatVnDate(drilldown.effectiveTo)}${channelSuffix} · ${meta.basis}${drilldown.totalAmountVnd !== null ? ` · Tổng cộng: ${currency(drilldown.totalAmountVnd)}` : ''}`}
        action={
          isFlowMetric ? (
            <Link
              href={buildReportHref(state, { tab: 'luong-kho', metric: undefined, drillFrom: undefined, drillTo: undefined, drillChannel: undefined, drillPage: undefined })}
              className="btn btn-secondary"
            >
              Xem biểu đồ Luồng kho
            </Link>
          ) : undefined
        }
      >
        <div className="drill-scope-bar" aria-label="Phạm vi lọc chứng từ đang áp dụng">
          <span className="drill-scope-chip">
            Kỳ: <strong>{formatVnDate(drilldown.effectiveFrom)} – {formatVnDate(drilldown.effectiveTo)}</strong>
            {isDateSubset && (
              <Link
                href={buildReportHref(state, { drillFrom: undefined, drillTo: undefined, drillPage: 1 })}
                scroll={false}
                className="text-link"
              >
                Mở rộng cả kỳ
              </Link>
            )}
          </span>

          {activeChannel && (
            <span className="drill-scope-chip">
              Kênh: <strong>{channelLabel(activeChannel)}</strong>
              <Link
                href={buildReportHref(state, { channel: '', drillChannel: undefined, drillPage: 1 })}
                scroll={false}
                className="text-link"
              >
                Tất cả kênh
              </Link>
            </span>
          )}

          {isFlowMetric && flowScopeLabel && (
            <span className="drill-scope-chip">
              Phạm vi kho: <strong>{flowScopeLabel}</strong>
            </span>
          )}
        </div>

        {drilldown.rows.length === 0 ? (
          <Empty
            kind="orders"
            title="Không có chứng từ trong khoảng đã chọn"
            text="Không có bản ghi nào khớp điều kiện của chỉ tiêu và khoảng ngày này."
          />
        ) : (
          <div className="table-scroll">
            {drilldown.metric === 'so' && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">Mã đơn</th>
                    <th scope="col">Khách hàng</th>
                    <th scope="col">Kênh</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col">Giá trị đơn</th>
                    <th scope="col">Chứng từ</th>
                    <th scope="col">Ngày lập</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => (
                    <tr key={String(r.order_code ?? i)}>
                      <th scope="row">
                        <Link href={orderUrl(String(r.order_code))} className="text-link code">{String(r.order_code)}</Link>
                        {Boolean(r.external_order_ref) && <small className="cell-sub code">Sàn: {String(r.external_order_ref)}</small>}
                      </th>
                      <td data-label="Khách hàng">{String(r.customer_name)}</td>
                      <td data-label="Kênh">{channelLabel(String(r.channel))}</td>
                      <td data-label="Trạng thái"><Status variant="neutral">{orderLabels[String(r.status)] ?? String(r.status)}</Status></td>
                      <td data-label="Giá trị đơn"><strong>{currency(String(r.total_amount))}</strong></td>
                      <td data-label="Chứng từ">
                        <div className="inline-actions">
                          {r.invoice_code ? <Link href={invoiceUrl(String(r.invoice_code))} className="text-link code">{String(r.invoice_code)}</Link> : <span className="secondary">—</span>}
                          {r.shipment_code ? <Link href={shipmentUrl(String(r.shipment_code))} className="text-link code">{String(r.shipment_code)}</Link> : null}
                        </div>
                      </td>
                      <td data-label="Ngày lập">{dateTime(r.created_at as Date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {drilldown.metric === 'invoice' && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">Mã hóa đơn</th>
                    <th scope="col">Đơn bán</th>
                    <th scope="col">Khách hàng</th>
                    <th scope="col">Kênh</th>
                    <th scope="col">Giá trị</th>
                    <th scope="col">Phát hành</th>
                    <th scope="col">Ghi chú hiệu lực</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => (
                    <tr key={String(r.invoice_code ?? i)}>
                      <th scope="row"><Link href={invoiceUrl(String(r.invoice_code))} className="text-link code">{String(r.invoice_code)}</Link></th>
                      <td data-label="Đơn bán"><Link href={orderUrl(String(r.order_code))} className="text-link code">{String(r.order_code)}</Link></td>
                      <td data-label="Khách hàng">{String(r.customer_name)}</td>
                      <td data-label="Kênh">{channelLabel(String(r.channel))}</td>
                      <td data-label="Giá trị"><strong>{currency(String(r.total_amount))}</strong></td>
                      <td data-label="Phát hành">{dateTime(r.issued_at as Date)}</td>
                      <td data-label="Ghi chú hiệu lực">
                        {r.voided_at ? (
                          <Status variant="warn">Void sau kỳ ({dateTime(r.voided_at as Date)})</Status>
                        ) : (
                          <Status variant="ok">{invoiceLabels[String(r.status)] ?? String(r.status)}</Status>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {drilldown.metric === 'gr' && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">Phiếu nhập</th>
                    <th scope="col">Đơn mua (PO)</th>
                    <th scope="col">Nhà cung cấp</th>
                    <th scope="col">Số dòng</th>
                    <th scope="col">Ngày nhận</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => (
                    <tr key={String(r.receipt_code ?? i)}>
                      <th scope="row"><Link href={receiptUrl(String(r.receipt_code))} className="text-link code">{String(r.receipt_code)}</Link></th>
                      <td data-label="Đơn mua (PO)"><Link href={poUrl(String(r.po_code))} className="text-link code">{String(r.po_code)}</Link></td>
                      <td data-label="Nhà cung cấp">{String(r.supplier_name)}</td>
                      <td data-label="Số dòng">{qty(Number(r.line_count))} dòng</td>
                      <td data-label="Ngày nhận">{dateTime(r.received_at as Date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {drilldown.metric === 'shp' && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">Phiếu xuất</th>
                    <th scope="col">Đơn bán</th>
                    <th scope="col">Khách hàng</th>
                    <th scope="col">Kênh</th>
                    <th scope="col">Vận chuyển</th>
                    <th scope="col">Số dòng xuất</th>
                    <th scope="col">Ngày bàn giao</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => (
                    <tr key={String(r.shipment_code ?? i)}>
                      <th scope="row"><Link href={shipmentUrl(String(r.shipment_code))} className="text-link code">{String(r.shipment_code)}</Link></th>
                      <td data-label="Đơn bán"><Link href={orderUrl(String(r.order_code))} className="text-link code">{String(r.order_code)}</Link></td>
                      <td data-label="Khách hàng">{String(r.customer_name)}</td>
                      <td data-label="Kênh">{channelLabel(String(r.channel))}</td>
                      <td data-label="Vận chuyển">{String(r.carrier_method)}{r.tracking_code ? ` · ${String(r.tracking_code)}` : ''}</td>
                      <td data-label="Số dòng xuất"><strong>{qty(Number(r.line_count))}</strong></td>
                      <td data-label="Ngày bàn giao">{dateTime(r.dispatched_at as Date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {drilldown.metric === 'returns' && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">Phiếu trả</th>
                    <th scope="col">Phiếu xuất / Đơn</th>
                    <th scope="col">Khách hàng</th>
                    <th scope="col">Dòng hoàn tốt</th>
                    <th scope="col">Dòng hoàn hỏng</th>
                    <th scope="col">Trạng thái khu hoàn</th>
                    <th scope="col">Ngày lập</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => (
                    <tr key={String(r.return_code ?? i)}>
                      <th scope="row"><Link href={returnUrl(String(r.return_code))} className="text-link code">{String(r.return_code)}</Link></th>
                      <td data-label="Phiếu xuất / Đơn">
                        <Link href={shipmentUrl(String(r.shipment_code))} className="text-link code">{String(r.shipment_code)}</Link>
                        {' · '}
                        <Link href={orderUrl(String(r.order_code))} className="text-link code">{String(r.order_code)}</Link>
                      </td>
                      <td data-label="Khách hàng">{String(r.customer_name)}</td>
                      <td data-label="Dòng hoàn tốt"><strong className="positive">{qty(Number(r.sellable_lines))}</strong></td>
                      <td data-label="Dòng hoàn hỏng"><strong>{qty(Number(r.damaged_lines))}</strong></td>
                      <td data-label="Trạng thái khu hoàn">
                        {Number(r.damaged_lines) === 0 ? (
                          <Status variant="neutral">Không có hỏng</Status>
                        ) : r.damaged_written_off_at ? (
                          <Status variant="ok">Đã tất toán</Status>
                        ) : (
                          <Status variant="warn">Chờ duyệt hủy</Status>
                        )}
                      </td>
                      <td data-label="Ngày lập">{dateTime(r.created_at as Date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {drilldown.metric === 'damage' && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">Mã hồ sơ</th>
                    <th scope="col">SKU</th>
                    <th scope="col">Số lượng</th>
                    <th scope="col">Lý do</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col">Ngày ghi nhận</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => (
                    <tr key={String(r.damage_code ?? i)}>
                      <th scope="row"><Link href={damageUrl(String(r.damage_code))} className="text-link code">{String(r.damage_code)}</Link></th>
                      <td data-label="SKU"><Link href={skuUrl(String(r.sku))} className="text-link code">{String(r.sku)}</Link></td>
                      <td data-label="Số lượng"><strong>{qty(Number(r.qty_base))} {unitLabel(String(r.base_unit))}</strong></td>
                      <td data-label="Lý do">{String(r.reason)}</td>
                      <td data-label="Trạng thái"><Status variant={r.status === 'QUARANTINED' ? 'warn' : 'ok'}>{damageLabels[String(r.status)] ?? String(r.status)}</Status></td>
                      <td data-label="Ngày ghi nhận">{dateTime(r.created_at as Date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {(drilldown.metric === 'flow_in' || drilldown.metric === 'flow_out') && (
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Nghiệp vụ</th>
                    <th scope="col">Chứng từ</th>
                    <th scope="col">Biến động ON_HAND</th>
                    <th scope="col">Thời điểm ghi sổ</th>
                  </tr>
                </thead>
                <tbody>
                  {drilldown.rows.map((r, i) => {
                    const refType = String(r.ref_type);
                    let refNode = <span className="secondary">—</span>;
                    if (refType === 'GOODS_RECEIPT' && r.receipt_code) {
                      refNode = <Link href={receiptUrl(String(r.receipt_code))} className="text-link code">{String(r.receipt_code)}</Link>;
                    } else if (refType === 'SHIPMENT' && r.shipment_code) {
                      refNode = <Link href={shipmentUrl(String(r.shipment_code))} className="text-link code">{String(r.shipment_code)}</Link>;
                    } else if (refType === 'DAMAGE_RECORD' && r.damage_code) {
                      refNode = <Link href={damageUrl(String(r.damage_code))} className="text-link code">{String(r.damage_code)}</Link>;
                    } else if (refType === 'SALES_RETURN' && r.return_code) {
                      refNode = <Link href={returnUrl(String(r.return_code))} className="text-link code">{String(r.return_code)}</Link>;
                    } else if (refType === 'SALES_ORDER' && r.order_code) {
                      refNode = <Link href={orderUrl(String(r.order_code))} className="text-link code">{String(r.order_code)}</Link>;
                    }
                    const delta = Number(r.qty_delta);
                    return (
                      <tr key={String(r.id ?? i)}>
                        <th scope="row">
                          <Link href={skuUrl(String(r.sku))} className="text-link code">{String(r.sku)}</Link>
                          <small className="cell-sub">{String(r.product_name)}</small>
                        </th>
                        <td data-label="Nghiệp vụ">{movementLabels[String(r.movement_type)] ?? String(r.movement_type)}</td>
                        <td data-label="Chứng từ">{refNode}</td>
                        <td data-label="Biến động ON_HAND">
                          <strong className={delta > 0 ? 'positive' : 'warning-text'}>
                            {signed(delta)} {unitLabel(String(r.base_unit))}
                          </strong>
                        </td>
                        <td data-label="Thời điểm ghi sổ">{dateTime(r.created_at as Date)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {totalPages > 1 && (
              <div className="pagination-bar">
                <span>Trang {qty(drilldown.page)} / {qty(totalPages)} ({qty(drilldown.total)} bản ghi)</span>
                <div className="inline-actions">
                  {drilldown.page > 1 && (
                    <Link
                      href={buildReportHref(state, { drillPage: drilldown.page - 1 }, 'chi-tiet-bao-cao')}
                      scroll={false}
                      className="btn btn-secondary"
                    >
                      <ArrowLeft size={14} aria-hidden="true" /> Trang trước
                    </Link>
                  )}
                  {drilldown.page < totalPages && (
                    <Link
                      href={buildReportHref(state, { drillPage: drilldown.page + 1 }, 'chi-tiet-bao-cao')}
                      scroll={false}
                      className="btn btn-secondary"
                    >
                      Trang sau <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
