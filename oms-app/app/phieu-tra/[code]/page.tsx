import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Info } from 'lucide-react';
import { WriteOffReturnDamagedForm } from '@/components/returns-damage-actions';
import { PageHead, Panel, Status } from '@/components/ui';
import { getSalesReturn } from '@/lib/data';
import {
  bucketLabels,
  channelLabel,
  currency,
  dateTime,
  invoiceLabels,
  invoiceUrl,
  movementLabels,
  orderLabels,
  orderUrl,
  qty,
  returnLabels,
  returnListUrl,
  shipmentUrl,
  signed,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

const noticeMap: Record<string, { variant: 'ok' | 'warn'; title: string; text: string }> = {
  created: { variant: 'ok', title: 'Đã ghi nhận phiếu trả hàng', text: 'Hàng tốt đã nhập lại tồn kho (H+); hàng hoàn hỏng đã ghi vào khu hoàn (D+); đơn chuyển Returned và invoice giữ nguyên.' },
  'already-returned': { variant: 'warn', title: 'Lần trả hàng này đã được ghi nhận trước đó', text: 'Hệ thống giữ nguyên phiếu trả hiện có và không cộng kho lần hai.' },
  settled: { variant: 'ok', title: 'Đã duyệt hủy hàng hoàn hỏng của phiếu trả', text: 'Đã ghi nhận WRITE_OFF / RETURNED_DAMAGED (D−) cho đúng phần hoàn hỏng thuộc phiếu trả này; H và Q không thay đổi.' },
  'already-settled': { variant: 'warn', title: 'Phần hoàn hỏng của phiếu trả đã được tất toán trước đó', text: 'Không ghi biến động giảm D lần hai.' },
};

export default async function SalesReturnDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const [{ code }, query, role] = await Promise.all([params, searchParams, getRole()]);
  const sr = await getSalesReturn(code);
  if (!sr) notFound();

  const noticeKey = typeof query.notice === 'string' ? query.notice : undefined;
  const notice = noticeKey ? noticeMap[noticeKey] : undefined;
  const hasRemainingDamaged = sr.damagedSummaryBySku.some(s => s.remaining_on_return > 0);

  return (
    <>
      <PageHead
        title={sr.return_code}
        description={`Phiếu trả hàng · Phiếu xuất ${sr.shipment_code} · Đơn ${sr.order_code}`}
        tag={<Status variant="ok">{returnLabels[sr.status] ?? sr.status}</Status>}
        back={{ href: returnListUrl, label: 'Phiếu trả hàng' }}
      />

      <div className="detail-stack">
        {notice && (
          <div className={`banner ${notice.variant === 'ok' ? 'banner-ok' : 'banner-warn'}`} role="status">
            {notice.variant === 'ok' ? <CheckCircle2 size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
            <div>
              <strong>{notice.title}</strong>
              <span>{notice.text}</span>
            </div>
          </div>
        )}

        <Panel title="Thông tin phiếu trả & chứng từ nguồn">
          <dl className="document-fields">
            <div><dt>Phiếu xuất nguồn</dt><dd><Link href={shipmentUrl(sr.shipment_code)} className="text-link code">{sr.shipment_code}</Link></dd></div>
            <div><dt>Đơn bán nguồn</dt><dd><Link href={orderUrl(sr.order_code)} className="text-link code">{sr.order_code}</Link> <span className="secondary">· {orderLabels[sr.order_status] ?? sr.order_status}</span></dd></div>
            <div>
              <dt>Invoice gốc (giữ nguyên)</dt>
              <dd>
                {sr.invoice_code ? (
                  <>
                    <Link href={invoiceUrl(sr.invoice_code)} className="text-link code">{sr.invoice_code}</Link>
                    {' · '}
                    <Status variant={sr.invoice_status === 'ISSUED' ? 'ok' : 'danger'}>{invoiceLabels[sr.invoice_status ?? ''] ?? sr.invoice_status}</Status>
                    {sr.invoice_total && <> · <strong>{currency(sr.invoice_total)}</strong></>}
                  </>
                ) : '—'}
              </dd>
            </div>
            <div><dt>Khách hàng / Kênh</dt><dd>{sr.customer_name} · {channelLabel(sr.channel)}{sr.external_order_ref ? ` (${sr.external_order_ref})` : ''}</dd></div>
            <div><dt>Người nhận trả / Thời điểm</dt><dd>{sr.processed_by_name} · {dateTime(sr.created_at)}</dd></div>
            <div><dt>Ghi chú trả hàng</dt><dd>{sr.note ?? <span className="secondary">—</span>}</dd></div>
          </dl>
        </Panel>

        <Panel title="Chi tiết phân loại trả theo dòng xuất" intro="Mỗi dòng trỏ về đúng shipment_item_id thuộc phiếu xuất nguồn.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Đã xuất</th>
                <th scope="col">Tốt nhập lại (H+)</th>
                <th scope="col">Hoàn hỏng (D+)</th>
                <th scope="col">Lý do</th>
              </tr>
            </thead>
            <tbody>
              {sr.lines.map(line => {
                const unit = unitLabel(line.base_unit);
                return (
                  <tr key={line.id}>
                    <th scope="row">
                      <Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link>
                      <small className="cell-sub">{line.product_name} · Xuất: <span className="code">{line.shipment_item_id}</span></small>
                    </th>
                    <td data-label="Đã xuất">{qty(line.shipped_base_qty)} {unit}</td>
                    <td data-label="Tốt nhập lại (H+)"><strong className="positive">{qty(line.sellable_base_qty)} {unit}</strong></td>
                    <td data-label="Hoàn hỏng (D+)"><strong>{qty(line.damaged_base_qty)} {unit}</strong></td>
                    <td data-label="Lý do">{line.reason ?? <span className="secondary">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        <Panel
          title="Xử lý khu hàng hoàn hỏng (R2)"
          intro="Chỉ tất toán một lần phần hoàn hỏng thuộc chính phiếu trả này (WRITE_OFF / RETURNED_DAMAGED), không lấy D của phiếu khác và không trừ H/Q."
        >
          {sr.damagedSummaryBySku.length === 0 ? (
            <div className="panel-body">
              <p className="secondary">Phiếu trả này không có hàng hoàn hỏng ở khu hoàn.</p>
            </div>
          ) : (
            <>
              <table className="data-table stack-table">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Hoàn hỏng trên phiếu</th>
                    <th scope="col">Đã tất toán (phiếu này)</th>
                    <th scope="col">Còn lại trên phiếu</th>
                    <th scope="col">Tổng D hiện tại của SKU</th>
                  </tr>
                </thead>
                <tbody>
                  {sr.damagedSummaryBySku.map(s => {
                    const unit = unitLabel(s.base_unit);
                    return (
                      <tr key={s.product_id}>
                        <th scope="row"><Link href={skuUrl(s.sku)} className="text-link code">{s.sku}</Link><small className="cell-sub">{s.product_name}</small></th>
                        <td data-label="Hoàn hỏng trên phiếu">{qty(s.damaged_on_return)} {unit}</td>
                        <td data-label="Đã tất toán (phiếu này)"><strong>{qty(s.written_off_on_return)} {unit}</strong></td>
                        <td data-label="Còn lại trên phiếu">
                          {s.remaining_on_return > 0 ? (
                            <Status variant="warn">{qty(s.remaining_on_return)} {unit}</Status>
                          ) : (
                            <Status variant="ok">0 {unit} · Đã tất toán</Status>
                          )}
                        </td>
                        <td data-label="Tổng D hiện tại của SKU">{qty(s.sku_returned_damaged_now)} {unit}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <div className="panel-body">
                {sr.damaged_written_off_at ? (
                  <dl className="document-fields" style={{ borderTop: 'none' }}>
                    <div><dt>Quyết định khu hoàn</dt><dd><Status variant="ok">Đã duyệt hủy hàng hoàn hỏng</Status></dd></div>
                    <div><dt>Người duyệt / Thời điểm</dt><dd>{sr.damaged_written_off_by_name} · {dateTime(sr.damaged_written_off_at)}</dd></div>
                    {sr.damaged_write_off_note && (
                      <div><dt>Ghi chú duyệt hủy</dt><dd>{sr.damaged_write_off_note}</dd></div>
                    )}
                  </dl>
                ) : hasRemainingDamaged ? (
                  role === 'MANAGER' ? (
                    <WriteOffReturnDamagedForm returnId={sr.id} />
                  ) : (
                    <p className="secondary">Đang chờ vai trò <strong>Admin/Manager</strong> duyệt hủy phần hàng hoàn hỏng của phiếu trả này.</p>
                  )
                ) : null}
              </div>
            </>
          )}
        </Panel>

        <Panel title="Biến động sổ kho của phiếu trả" intro="Các dòng RETURN_RESTOCK (H+), RETURN_DAMAGED (D+) và WRITE_OFF (D−) gắn với phiếu trả này.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">SKU</th>
                <th scope="col">Nghiệp vụ</th>
                <th scope="col">Loại số dư</th>
                <th scope="col">Biến động</th>
                <th scope="col">Ghi nhận</th>
              </tr>
            </thead>
            <tbody>
              {sr.movements.map(m => (
                <tr key={m.id}>
                  <th scope="row"><Link href={`${skuUrl(m.sku)}#nhat-ky`} className="text-link code">{m.sku}</Link></th>
                  <td data-label="Nghiệp vụ">{movementLabels[m.movement_type] ?? m.movement_type}<small className="cell-sub code">{m.movement_type}</small></td>
                  <td data-label="Loại số dư">{bucketLabels[m.balance_bucket]} <span className="code secondary">({m.balance_bucket})</span></td>
                  <td data-label="Biến động"><strong className={m.qty_delta > 0 ? 'positive' : ''}>{signed(m.qty_delta)} {unitLabel(m.base_unit)}</strong></td>
                  <td data-label="Ghi nhận">{dateTime(m.created_at)}<small className="cell-sub">{m.actor}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
