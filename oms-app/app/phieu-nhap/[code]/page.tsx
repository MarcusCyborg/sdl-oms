import Link from 'next/link';
import { notFound } from 'next/navigation';
import { RelatedDraftsPanel } from '@/components/related-drafts-panel';
import { PageHead, Panel, Status } from '@/components/ui';
import { getReceipt } from '@/lib/data';
import { dateTime, poStatusLabel, poUrl, qty, skuUrl, unitLabel } from '@/lib/format';

export default async function ReceiptPage({ params }: { params: Promise<{ code: string }> }) {
  const receipt = await getReceipt((await params).code);
  if (!receipt) notFound();
  return (
    <>
      <PageHead
        title={receipt.receipt_code}
        description="Phiếu nhập kho"
        tag={<Status>Đã ghi nhận</Status>}
        back={{ href: '/phieu-nhap', label: 'Phiếu nhập' }}
      />
      <div className="detail-stack">
        <Panel title="Thông tin phiếu">
          <dl className="document-fields">
            <div>
              <dt>Đơn mua nguồn</dt>
              <dd>
                <Link className="text-link code" href={poUrl(receipt.po_code)}>{receipt.po_code}</Link>
                {' '}
                <span className="secondary">· {poStatusLabel(receipt.po_status, receipt.po_approved_by, receipt.po_sent_at)}</span>
              </dd>
            </div>
            <div><dt>Nhà cung cấp</dt><dd>{receipt.supplier}</dd></div>
            <div><dt>Người ghi nhận</dt><dd>{receipt.actor}</dd></div>
            <div><dt>Thời điểm nhận</dt><dd>{dateTime(receipt.received_at)}</dd></div>
          </dl>
          {receipt.note && <div className="panel-foot">{receipt.note}</div>}
        </Panel>
        <Panel title="Hàng thực nhập" intro="Đối chiếu số lượng nhận và biến động đã ghi của từng SKU.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Số nhận</th>
                <th scope="col">Theo đơn vị cơ sở</th>
                <th scope="col"><span className="sr-only">Nhật ký</span></th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map(line => (
                <tr key={line.id}>
                  <th scope="row">
                    <Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link>
                    <small className="cell-sub">{line.name}</small>
                  </th>
                  <td data-label="Số nhận">{qty(line.input_qty)} {line.unit_name.toLowerCase()}</td>
                  <td data-label="Theo đơn vị cơ sở"><strong>{qty(line.received_base_qty)} {unitLabel(line.base_unit)}</strong></td>
                  <td className="open-cell"><Link href={`${skuUrl(line.sku)}#nhat-ky`} className="text-link">Xem nhật ký kho</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <RelatedDraftsPanel
          drafts={receipt.suggestedDrafts}
          title="Đơn bán nháp liên quan có thể xác nhận lại"
          intro="Sau khi nhập hàng, chỉ khi Sales chủ động mở lại đơn và xác nhận thì hệ thống mới giữ hàng và cấp invoice."
        />
      </div>
    </>
  );
}
