import Link from 'next/link';
import { Panel, Status } from '@/components/ui';
import type { RelatedDraftOrder } from '@/lib/data';
import { channelLabel, orderUrl, qty, skuUrl, unitLabel } from '@/lib/format';

export function RelatedDraftsPanel({
  drafts,
  title = 'Đơn bán nháp liên quan',
  intro = 'Sau khi nhập hàng, chỉ khi Sales chủ động mở lại đơn và xác nhận thì hệ thống mới giữ tồn và cấp invoice.',
}: {
  drafts: RelatedDraftOrder[];
  title?: string;
  intro?: string;
}) {
  if (drafts.length === 0) return null;

  return (
    <Panel title={title} intro={intro}>
      <table className="data-table stack-table">
        <thead>
          <tr>
            <th scope="col">Đơn bán</th>
            <th scope="col">Kênh / Khách</th>
            <th scope="col">SKU</th>
            <th scope="col">Nhu cầu đơn</th>
            <th scope="col">Khả dụng hiện tại</th>
            <th scope="col">Trạng thái xác nhận</th>
            <th scope="col"><span className="sr-only">Mở đơn</span></th>
          </tr>
        </thead>
        <tbody>
          {drafts.map(row => {
            const unit = unitLabel(row.base_unit);
            return (
              <tr key={`${row.order_code}-${row.sku}`}>
                <th scope="row">
                  <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                  {row.external_order_ref && <small className="cell-sub code">Sàn: {row.external_order_ref}</small>}
                </th>
                <td data-label="Kênh / Khách">
                  {channelLabel(row.channel)}
                  <small className="cell-sub">{row.customer_name}</small>
                </td>
                <td data-label="SKU">
                  <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                  <small className="cell-sub">{row.product_name}</small>
                </td>
                <td data-label="Nhu cầu đơn"><strong>{qty(row.demanded)} {unit}</strong></td>
                <td data-label="Khả dụng hiện tại">{qty(row.available)} {unit}</td>
                <td data-label="Trạng thái xác nhận">
                  {row.order_ready ? (
                    <Status variant="ok">Đủ tồn — sẵn sàng xác nhận</Status>
                  ) : row.shortage > 0 ? (
                    <Status variant="warn">Còn thiếu {qty(row.shortage)} {unit}</Status>
                  ) : (
                    <Status variant="warn">Còn SKU khác thiếu tồn</Status>
                  )}
                </td>
                <td className="open-cell">
                  <Link href={orderUrl(row.order_code)} className="text-link">Mở đơn</Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}
