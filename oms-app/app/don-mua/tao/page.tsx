import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { PurchaseOrderForm } from '@/components/purchase-form';
import { PageHead, Panel, Status } from '@/components/ui';
import { getPurchaseOrderFormOptions, listReorderAlerts, listShortageDrafts } from '@/lib/data';
import { orderUrl, poListUrl, qty, skuUrl, unitLabel } from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function CreatePurchaseOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ sku?: string | string[]; order?: string | string[]; reason?: string | string[] }>;
}) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const preselectedSku = typeof params.sku === 'string' ? params.sku.trim() : undefined;
  const preselectedOrder = typeof params.order === 'string' ? params.order.trim() : undefined;
  const reasonHint = typeof params.reason === 'string' ? params.reason.trim() : undefined;

  if (role !== 'WAREHOUSE') {
    return (
      <>
        <PageHead title="Tạo đề nghị mua (PO)" description="Lập đơn mua bổ sung gửi Quản lý duyệt." back={{ href: poListUrl, label: 'Đơn mua' }} />
        <div className="banner banner-warn" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Chỉ vai trò Warehouse Staff mới được lập đề nghị mua (PO)</strong>
            <span>Hãy chuyển vai trò demo sang Warehouse Staff ở thanh trên cùng hoặc <Link href={poListUrl} className="text-link">quay lại danh sách</Link>.</span>
          </div>
        </div>
      </>
    );
  }

  const [{ suppliers, units }, reorderAlerts, shortageDrafts] = await Promise.all([
    getPurchaseOrderFormOptions(),
    listReorderAlerts(),
    listShortageDrafts(),
  ]);

  let preselectedReason = '';
  if (preselectedOrder && preselectedSku) {
    const draftMatch = shortageDrafts.find(
      d => d.order_code.toLowerCase() === preselectedOrder.toLowerCase() && d.sku.toLowerCase() === preselectedSku.toLowerCase(),
    );
    if (draftMatch) {
      preselectedReason = `Bù đơn nháp thiếu ${draftMatch.order_code}${draftMatch.external_order_ref ? ` (${draftMatch.external_order_ref})` : ''}: ${draftMatch.sku} thiếu ${draftMatch.shortage} ${unitLabel(draftMatch.base_unit)}`;
    } else {
      preselectedReason = `Bù đơn nháp thiếu ${preselectedOrder} (${preselectedSku})`;
    }
  } else if (preselectedSku) {
    const reorderMatch = reorderAlerts.find(a => a.sku.toLowerCase() === preselectedSku.toLowerCase());
    if (reorderMatch) {
      const net = reorderMatch.on_hand - reorderMatch.quarantine;
      preselectedReason = `Dưới ngưỡng nhập ${reorderMatch.sku}: H − Q = ${net} < ngưỡng ${reorderMatch.reorder_point} ${unitLabel(reorderMatch.base_unit)}`;
    } else if (reasonHint === 'shortage') {
      preselectedReason = `Bù đơn nháp thiếu cho ${preselectedSku}`;
    } else if (reasonHint === 'reorder') {
      preselectedReason = `Nhập bổ sung dưới ngưỡng cho ${preselectedSku}`;
    }
  }

  return (
    <>
      <PageHead
        title="Tạo đề nghị mua (PO)"
        description="Xem H − Q, lượng đang về và nhu cầu đơn thiếu để chọn nhà cung cấp, quy cách và số lượng đặt."
        back={{ href: poListUrl, label: 'Đơn mua' }}
      />

      <div className="detail-stack">
        {(reorderAlerts.length > 0 || shortageDrafts.length > 0) && (
          <Panel
            title="Cơ sở đề nghị mua hiện tại"
            intro="Số liệu thực tế để Kho quyết định số lượng đặt thêm (đang về chưa tính vào tồn khả dụng)."
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Lý do</th>
                  <th scope="col">H − Q</th>
                  <th scope="col">Ngưỡng / Thiếu</th>
                  <th scope="col">Đang về</th>
                </tr>
              </thead>
              <tbody>
                {reorderAlerts.map(item => {
                  const unit = unitLabel(item.base_unit);
                  return (
                    <tr key={`alert-${item.sku}`}>
                      <th scope="row">
                        <Link href={skuUrl(item.sku)} className="text-link code">{item.sku}</Link>
                        <small className="cell-sub">{item.name}</small>
                      </th>
                      <td data-label="Lý do"><Status variant="warn">Dưới ngưỡng nhập</Status></td>
                      <td data-label="H − Q"><strong>{qty(item.on_hand - item.quarantine)} {unit}</strong></td>
                      <td data-label="Ngưỡng / Thiếu">Ngưỡng {qty(item.reorder_point)} {unit}</td>
                      <td data-label="Đang về">{qty(item.incoming)} {unit}</td>
                    </tr>
                  );
                })}
                {shortageDrafts.map(row => {
                  const unit = unitLabel(row.base_unit);
                  return (
                    <tr key={`short-${row.order_code}-${row.sku}`}>
                      <th scope="row">
                        <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                        <small className="cell-sub">{row.product_name}</small>
                      </th>
                      <td data-label="Lý do">
                        Đơn thiếu <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                        {row.external_order_ref ? ` (${row.external_order_ref})` : ''}
                      </td>
                      <td data-label="H − Q">{qty(row.on_hand - row.quarantine)} {unit}</td>
                      <td data-label="Ngưỡng / Thiếu"><Status variant="warn">Thiếu {qty(row.shortage)} {unit}</Status></td>
                      <td data-label="Đang về">{qty(row.incoming)} {unit}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        )}

        <Panel title="Thông tin đề nghị mua" intro="Lưu PO Draft để chỉnh sửa sau, hoặc lưu và trình Quản lý duyệt ngay.">
          <PurchaseOrderForm
            suppliers={suppliers}
            units={units}
            preselectedSku={preselectedSku}
            preselectedReason={preselectedReason}
          />
        </Panel>
      </div>
    </>
  );
}
