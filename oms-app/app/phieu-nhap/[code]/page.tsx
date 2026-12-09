import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PrintableDocumentShell } from '@/components/document-print-controls';
import { WarehouseSlipVoucher } from '@/components/print-vouchers';
import { RelatedDraftsPanel } from '@/components/related-drafts-panel';
import { Panel, Status } from '@/components/ui';
import { getReceipt } from '@/lib/data';
import { dateTime, orderLabels, orderUrl, poStatusLabel, poUrl, qty, skuUrl, unitLabel } from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ preview?: string | string[]; print?: string | string[] }>;
}) {
  const [{ code }, sp, role] = await Promise.all([params, searchParams, getRole()]);
  const receipt = await getReceipt(code);
  if (!receipt) notFound();

  const defaultPreview = sp.preview === '1';
  const autoPrint = sp.print === '1';

  return (
    <PrintableDocumentShell
      title={receipt.receipt_code}
      description="Phiếu nhập kho"
      tag={<Status>Đã ghi nhận</Status>}
      back={{ href: '/phieu-nhap', label: 'Phiếu nhập' }}
      excelHref={`/phieu-nhap/${encodeURIComponent(receipt.receipt_code)}/xuat`}
      excelLabel="Xuất Excel (.xlsx)"
      defaultPreview={defaultPreview}
      autoPrint={autoPrint}
      voucher={
        <WarehouseSlipVoucher
          slip={{
            mode: 'IN',
            documentCode: receipt.receipt_code,
            documentDate: receipt.received_at,
            approvedByName: receipt.po_approved_by_name,
            actorName: receipt.actor,
            sourceRefCode: receipt.po_code,
            sourceStatusLabel: poStatusLabel(receipt.po_status, receipt.po_approved_by, receipt.po_sent_at),
            partnerLabel: 'NHÀ CUNG CẤP (SUPPLIER)',
            partnerName: receipt.supplier,
            note: receipt.note,
            lines: receipt.lines.map(l => ({
              id: l.id,
              sku: l.sku,
              name: l.name,
              unitName: l.unit_name,
              baseUnit: l.base_unit,
              baseQtyPerUnit: l.base_qty_per_unit_snapshot,
              inputQty: l.input_qty,
              baseQty: l.received_base_qty,
            })),
          }}
        />
      }
    >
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

        {role === 'WAREHOUSE' && receipt.reservationBlockedOrders.length > 0 && (
          <Panel
            title="Đơn đang thiếu giữ có SKU vừa nhận"
            intro="Danh sách làm việc hiện tại cho các SKU thực nhận trên phiếu này (không gắn riêng phiếu nhập cho một đơn). Khả dụng (V) là tồn dùng chung hiện tại của từng SKU — Kho chọn đúng đơn để mở và bấm “Giữ bù tồn cho đơn”."
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Đơn bán</th>
                  <th scope="col">SKU / Mã dòng</th>
                  <th scope="col">Đã giữ / Cần</th>
                  <th scope="col">Thiếu giữ</th>
                  <th scope="col">Khả dụng SKU (V)</th>
                  <th scope="col"><span className="sr-only">Mở đơn để giữ bù</span></th>
                </tr>
              </thead>
              <tbody>
                {receipt.reservationBlockedOrders.map(row => {
                  const unit = unitLabel(row.base_unit);
                  return (
                    <tr key={row.sales_order_item_id}>
                      <th scope="row">
                        <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                        <small className="cell-sub">{orderLabels[row.order_status] ?? row.order_status}</small>
                      </th>
                      <td data-label="SKU / Mã dòng">
                        <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                        <small className="cell-sub code">{row.sales_order_item_id}</small>
                      </td>
                      <td data-label="Đã giữ / Cần">{qty(row.reserved_qty)} / {qty(row.base_qty)} {unit}</td>
                      <td data-label="Thiếu giữ"><Status variant="warn">Thiếu {qty(row.shortage_qty)} {unit}</Status></td>
                      <td data-label="Khả dụng SKU (V)">
                        <strong className={row.available_now > 0 ? 'positive' : ''}>{qty(row.available_now)} {unit}</strong>
                      </td>
                      <td className="open-cell">
                        <Link href={orderUrl(row.order_code)} className="text-link">Mở đơn để giữ bù</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        )}

        <RelatedDraftsPanel
          drafts={receipt.suggestedDrafts}
          title="Đơn bán nháp liên quan có thể xác nhận lại"
          intro="Sau khi nhập hàng, chỉ khi Sales chủ động mở lại đơn và xác nhận thì hệ thống mới giữ hàng và cấp invoice."
        />
      </div>
    </PrintableDocumentShell>
  );
}
