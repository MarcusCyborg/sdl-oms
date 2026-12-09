import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHead, Panel, Status } from '@/components/ui';
import { getInvoice } from '@/lib/data';
import {
  channelLabel,
  currency,
  dateTime,
  invoiceLabels,
  orderLabels,
  orderUrl,
  qty,
  shipmentUrl,
  skuUrl,
  unitLabel,
} from '@/lib/format';

export default async function InvoicePage({ params }: { params: Promise<{ code: string }> }) {
  const invoice = await getInvoice((await params).code);
  if (!invoice) notFound();

  return (
    <>
      <PageHead
        title={invoice.invoice_code}
        description={`Hóa đơn bán hàng (chỉ đọc) · Đơn ${invoice.order_code}`}
        tag={<Status variant={invoice.status === 'ISSUED' ? 'ok' : 'danger'}>{invoiceLabels[invoice.status] ?? invoice.status}</Status>}
        back={{ href: orderUrl(invoice.order_code), label: `Đơn ${invoice.order_code}` }}
      />
      <div className="detail-stack">
        <Panel title="Thông tin invoice">
          <dl className="document-fields">
            <div><dt>Đơn bán nguồn</dt><dd><Link href={orderUrl(invoice.order_code)} className="text-link code">{invoice.order_code}</Link> <span className="secondary">· {orderLabels[invoice.order_status] ?? invoice.order_status}</span></dd></div>
            <div><dt>Trạng thái invoice</dt><dd>{invoice.status} ({invoiceLabels[invoice.status] ?? invoice.status})</dd></div>
            <div><dt>Khách hàng</dt><dd>{invoice.customer_name}</dd></div>
            <div><dt>Kênh bán</dt><dd>{channelLabel(invoice.channel)}{invoice.external_order_ref ? ` · ${invoice.external_order_ref}` : ''}</dd></div>
            <div><dt>Địa chỉ xuất hóa đơn</dt><dd>{invoice.bill_to_address}</dd></div>
            <div><dt>Địa chỉ giao hàng</dt><dd>{invoice.ship_to_address}</dd></div>
            <div><dt>Thời điểm phát hành</dt><dd>{dateTime(invoice.issued_at)}</dd></div>
            {invoice.voided_at && (
              <div><dt>Thời điểm hủy (Void)</dt><dd>{dateTime(invoice.voided_at)}</dd></div>
            )}
            <div><dt>Tổng tiền</dt><dd><strong>{currency(invoice.total_amount)}</strong></dd></div>
            {invoice.shipment_code && (
              <div><dt>Phiếu xuất liên quan</dt><dd><Link href={shipmentUrl(invoice.shipment_code)} className="text-link code">{invoice.shipment_code}</Link></dd></div>
            )}
          </dl>
        </Panel>

        <Panel title="Chi tiết dòng hàng đã chốt" intro="Giá và quy cách lấy theo bản chụp tại thời điểm lập và xác nhận đơn.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Số lượng bán</th>
                <th scope="col">Quy đổi cơ sở</th>
                <th scope="col">Đơn giá</th>
                <th scope="col">Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map(line => (
                <tr key={line.id}>
                  <th scope="row">
                    <Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link>
                    <small className="cell-sub">{line.product_name}</small>
                  </th>
                  <td data-label="Số lượng bán">{qty(line.input_qty)} {line.unit_name}</td>
                  <td data-label="Quy đổi cơ sở">{qty(line.base_qty)} {unitLabel(line.base_unit)}</td>
                  <td data-label="Đơn giá">{currency(line.price_per_input_unit)}</td>
                  <td data-label="Thành tiền"><strong>{currency(Number(line.price_per_input_unit) * line.input_qty)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="panel-foot">Tổng invoice: <strong>{currency(invoice.total_amount)}</strong></div>
        </Panel>
      </div>
    </>
  );
}
