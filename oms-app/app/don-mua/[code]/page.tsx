import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHead, Panel, Status } from '@/components/ui';
import { getPurchaseOrder } from '@/lib/data';
import { dateTime, poLabels, qty, receiptUrl, skuUrl, unitLabel } from '@/lib/format';

export default async function PurchasePage({ params }: { params: Promise<{ code: string }> }) {
  const po = await getPurchaseOrder((await params).code);
  if (!po) notFound();
  return <>
    <PageHead title={po.po_code} description={`Đơn mua · ${po.supplier}`} tag={<Status variant="neutral">{poLabels[po.status]}</Status>} back={{ href: '/phieu-nhap', label: 'Phiếu nhập' }} />
    <div className="detail-stack">
      <Panel title="Tiến độ nhận">
        <dl className="document-fields">
          <div><dt>Đã gửi nhà cung cấp</dt><dd>{po.sent_at ? dateTime(po.sent_at) : 'Chưa gửi'}</dd></div>
          <div><dt>Đóng đơn</dt><dd>{po.closed_at ? dateTime(po.closed_at) : 'Chưa đóng'}</dd></div>
        </dl>
        <table className="data-table stack-table separated"><thead><tr><th scope="col">Sản phẩm / SKU</th><th scope="col">Đã đặt</th><th scope="col">Đã nhận</th><th scope="col">Đang về</th></tr></thead>
          <tbody>{po.lines.map(line => {
            const unit = unitLabel(line.base_unit);
            const incoming = po.sent_at && ['OPEN', 'PARTIALLY_RECEIVED'].includes(po.status) ? Math.max(0, line.ordered - line.received) : 0;
            return <tr key={line.id}><th scope="row"><Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link><small className="cell-sub">{line.name}</small></th>
              <td data-label="Đã đặt">{qty(line.ordered)} {unit}</td><td data-label="Đã nhận">{qty(line.received)} {unit}</td><td data-label="Đang về">{qty(incoming)} {unit}</td></tr>;
          })}</tbody>
        </table>
      </Panel>
      <Panel title="Phiếu nhập liên quan"><ul className="document-list">{po.receipts.length ? po.receipts.map(gr => <li key={gr.receipt_code}><Link href={receiptUrl(gr.receipt_code)} className="text-link code">{gr.receipt_code}</Link><span>{dateTime(gr.received_at)}</span></li>) : <li>Chưa có phiếu nhập.</li>}</ul></Panel>
    </div>
  </>;
}
