import Link from 'next/link';
import { ArrowRight, Plus } from 'lucide-react';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { listPendingPurchaseApprovals, listPurchaseOrders, listReorderAlerts, listShortageDrafts } from '@/lib/data';
import {
  dateTime,
  orderUrl,
  poCreateUrl,
  poStatusLabel,
  poStatusVariant,
  poUrl,
  qty,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function PurchaseOrdersPage() {
  const role = await getRole();
  const warehouse = role === 'WAREHOUSE';
  const manager = role === 'MANAGER';
  const [purchaseOrders, reorderAlerts, shortageDrafts, pendingApprovals] = await Promise.all([
    listPurchaseOrders(),
    warehouse ? listReorderAlerts() : Promise.resolve([]),
    warehouse ? listShortageDrafts() : Promise.resolve([]),
    manager ? listPendingPurchaseApprovals() : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHead
        title="Đơn mua hàng (PO)"
        description={
          manager
            ? 'Duyệt hoặc trả sửa đề nghị mua từ Kho và theo dõi tiến độ nhập.'
            : warehouse
              ? 'Lập đề nghị mua từ SKU dưới ngưỡng hoặc đơn thiếu, gửi NCC và ghi nhận nhập nhiều đợt.'
              : 'Theo dõi đơn mua bổ sung và lượng hàng đang về theo từng SKU.'
        }
        action={
          warehouse ? (
            <Link href={poCreateUrl} className="btn btn-primary">
              <Plus size={16} aria-hidden="true" />
              Tạo đề nghị mua
            </Link>
          ) : undefined
        }
      />

      <div className="detail-stack">
        {manager && pendingApprovals.length > 0 && (
          <Panel
            title="Hàng đợi duyệt đề nghị mua"
            intro="Quản lý duyệt hoặc trả sửa về Draft để Kho điều chỉnh."
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã PO</th>
                  <th scope="col">Nhà cung cấp</th>
                  <th scope="col">Lý do mua</th>
                  <th scope="col">Tổng đặt cơ sở</th>
                  <th scope="col">Ngày lập</th>
                  <th scope="col"><span className="sr-only">Mở</span></th>
                </tr>
              </thead>
              <tbody>
                {pendingApprovals.map(po => (
                  <tr key={po.id}>
                    <th scope="row">
                      <Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link>
                    </th>
                    <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                    <td data-label="Lý do mua">{po.reason ?? <span className="secondary">Đề nghị nhập bổ sung</span>}</td>
                    <td data-label="Tổng đặt cơ sở"><strong>{qty(po.ordered_total)}</strong> ({po.line_count} dòng)</td>
                    <td data-label="Ngày lập">{dateTime(po.created_at)}</td>
                    <td className="open-cell">
                      <Link href={poUrl(po.po_code)} className="text-link">Xem &amp; duyệt</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}

        {warehouse && (reorderAlerts.length > 0 || shortageDrafts.length > 0) && (
          <Panel
            title="Gợi ý cần đề nghị mua bổ sung"
            intro="Chọn SKU dưới ngưỡng (H − Q < ngưỡng) hoặc đơn nháp đang thiếu để lập PO."
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Lý do mua</th>
                  <th scope="col">H − Q / Khả dụng</th>
                  <th scope="col">Đang về</th>
                  <th scope="col"><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody>
                {reorderAlerts.map(item => {
                  const unit = unitLabel(item.base_unit);
                  const net = item.on_hand - item.quarantine;
                  return (
                    <tr key={`reorder-${item.sku}`}>
                      <th scope="row">
                        <Link href={skuUrl(item.sku)} className="text-link code">{item.sku}</Link>
                        <small className="cell-sub">{item.name}</small>
                      </th>
                      <td data-label="Lý do mua">
                        <Status variant="warn">Dưới ngưỡng ({qty(item.reorder_point)} {unit})</Status>
                      </td>
                      <td data-label="H − Q / Khả dụng">
                        <strong>H − Q = {qty(net)} {unit}</strong>
                      </td>
                      <td data-label="Đang về">{qty(item.incoming)} {unit}</td>
                      <td className="open-cell">
                        <Link href={`${poCreateUrl}?sku=${encodeURIComponent(item.sku)}&reason=reorder`} className="text-link">
                          Đề nghị mua bù
                        </Link>
                      </td>
                    </tr>
                  );
                })}
                {shortageDrafts.map(row => {
                  const unit = unitLabel(row.base_unit);
                  return (
                    <tr key={`draft-${row.order_code}-${row.sku}`}>
                      <th scope="row">
                        <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                        <small className="cell-sub">{row.product_name}</small>
                      </th>
                      <td data-label="Lý do mua">
                        Đơn <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                        {row.external_order_ref ? ` (${row.external_order_ref})` : ''} thiếu <strong>{qty(row.shortage)} {unit}</strong>
                      </td>
                      <td data-label="H − Q / Khả dụng">
                        H − Q = {qty(row.on_hand - row.quarantine)} · Khả dụng {qty(row.available)} {unit}
                      </td>
                      <td data-label="Đang về">{qty(row.incoming)} {unit}</td>
                      <td className="open-cell">
                        <Link
                          href={`${poCreateUrl}?sku=${encodeURIComponent(row.sku)}&order=${encodeURIComponent(row.order_code)}&reason=shortage`}
                          className="text-link"
                        >
                          Đề nghị mua bù
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        )}

        <Panel title="Danh sách đơn mua hàng">
          {purchaseOrders.length === 0 ? (
            <Empty
              title="Chưa có đơn mua hàng"
              text="Đơn mua bổ sung và đơn mua đầu kỳ sẽ xuất hiện tại đây."
            >
              {warehouse && (
                <Link href={poCreateUrl} className="text-link">
                  Tạo đề nghị mua đầu tiên
                </Link>
              )}
            </Empty>
          ) : (
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã PO</th>
                  <th scope="col">Nhà cung cấp</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Đã đặt / Đã nhận</th>
                  <th scope="col">Đang về</th>
                  <th scope="col">Phiếu nhập</th>
                  <th scope="col">Ngày tạo</th>
                  <th scope="col"><span className="sr-only">Chi tiết</span></th>
                </tr>
              </thead>
              <tbody>
                {purchaseOrders.map(po => (
                  <tr key={po.id}>
                    <th scope="row">
                      <Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link>
                      {po.reason && <small className="cell-sub">{po.reason}</small>}
                    </th>
                    <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                    <td data-label="Trạng thái">
                      <Status variant={poStatusVariant(po.status, po.approved_by, po.sent_at)}>
                        {poStatusLabel(po.status, po.approved_by, po.sent_at)}
                      </Status>
                    </td>
                    <td data-label="Đã đặt / Đã nhận">
                      <strong>{qty(po.received_total)}</strong> / {qty(po.ordered_total)}
                    </td>
                    <td data-label="Đang về">{qty(po.incoming_total)}</td>
                    <td data-label="Phiếu nhập">{qty(po.receipt_count)} phiếu</td>
                    <td data-label="Ngày tạo">{dateTime(po.created_at)}</td>
                    <td className="open-cell">
                      <Link href={poUrl(po.po_code)} className="row-link" aria-label={`Xem đơn mua ${po.po_code}`}>
                        <span className="mobile-only">Chi tiết</span>
                        <ArrowRight size={17} aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </>
  );
}
