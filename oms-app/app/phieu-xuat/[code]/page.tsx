import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { PrintableDocumentShell } from '@/components/document-print-controls';
import { CompleteOrderButton } from '@/components/order-actions';
import { WarehouseSlipVoucher } from '@/components/print-vouchers';
import { CreateReturnForm } from '@/components/returns-damage-actions';
import { Panel, Status } from '@/components/ui';
import { getShipment } from '@/lib/data';
import {
  bucketLabels,
  channelLabel,
  dateTime,
  invoiceUrl,
  movementLabels,
  needsReorder,
  orderLabels,
  orderUrl,
  qty,
  returnUrl,
  signed,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function ShipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ notice?: string | string[]; preview?: string | string[]; print?: string | string[] }>;
}) {
  const [{ code }, query, role] = await Promise.all([params, searchParams, getRole()]);
  const shipment = await getShipment(code);
  if (!shipment) notFound();

  const completedNotice = query.notice === 'completed';
  const defaultPreview = query.preview === '1';
  const autoPrint = query.print === '1';
  const reorderAlerts = [
    ...new Map(
      shipment.lines
        .filter(l => needsReorder(l.on_hand_now, l.quarantine_now, l.reorder_point))
        .map(l => [l.sku, l]),
    ).values(),
  ];
  const canReturn = !shipment.salesReturn && (shipment.order_status === 'SHIPPED' || shipment.order_status === 'COMPLETED');
  const submissionToken = canReturn && role === 'WAREHOUSE' ? randomUUID() : '';

  return (
    <PrintableDocumentShell
      title={shipment.shipment_code}
      description={`Phiếu xuất kho · Đơn ${shipment.order_code}`}
      tag={<Status variant={shipment.order_status === 'RETURNED' ? 'warn' : 'ok'}>{orderLabels[shipment.order_status] ?? shipment.order_status}</Status>}
      back={{ href: orderUrl(shipment.order_code), label: `Đơn ${shipment.order_code}` }}
      excelHref={`/phieu-xuat/${encodeURIComponent(shipment.shipment_code)}/xuat`}
      excelLabel="Xuất Excel (.xlsx)"
      defaultPreview={defaultPreview}
      autoPrint={autoPrint}
      voucher={
        <WarehouseSlipVoucher
          slip={{
            mode: 'OUT',
            documentCode: shipment.shipment_code,
            documentDate: shipment.dispatched_at,
            approvedByName: shipment.order_created_by_name,
            actorName: shipment.dispatched_by_name,
            sourceRefCode: shipment.order_code,
            sourceStatusLabel: orderLabels[shipment.order_status] ?? shipment.order_status,
            partnerLabel: 'KHÁCH HÀNG & ĐỊA CHỈ GIAO',
            partnerName: `${shipment.customer_name} — ${shipment.ship_to_address}`,
            extraMeta: [
              {
                label: 'KÊNH BÁN',
                value: `${channelLabel(shipment.channel)}${shipment.external_order_ref ? ` · ${shipment.external_order_ref}` : ''}`,
              },
              { label: 'INVOICE', value: shipment.invoice_code ?? '—' },
              {
                label: 'VẬN CHUYỂN & TRACKING',
                value: `${shipment.carrier_method}${shipment.tracking_code ? ` · ${shipment.tracking_code}` : ''}`,
              },
            ],
            lines: shipment.lines.map(l => ({
              id: l.id,
              sku: l.sku,
              name: l.product_name,
              unitName: l.unit_name,
              baseUnit: l.base_unit,
              baseQtyPerUnit: l.base_qty_per_unit_snapshot,
              inputQty: l.input_qty,
              baseQty: l.shipped_base_qty,
            })),
          }}
        />
      }
    >
      <div className="detail-stack">
        {completedNotice && (
          <div className="banner banner-ok" role="status">
            <CheckCircle2 size={18} aria-hidden="true" />
            <div>
              <strong>Đã đánh dấu giao thành công</strong>
              <span>Đơn {shipment.order_code} chuyển sang Hoàn tất (Completed) và không thay đổi số dư kho.</span>
            </div>
          </div>
        )}

        {reorderAlerts.length > 0 && (
          <div className="banner banner-warn" role="status">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Cảnh báo dưới ngưỡng nhập sau xuất</strong>
              <ul className="banner-list">
                {reorderAlerts.map(l => (
                  <li key={l.id}>
                    <Link href={skuUrl(l.sku)} className="text-link code">{l.sku}</Link>: H − Q = {qty(l.on_hand_now - l.quarantine_now)} {unitLabel(l.base_unit)} &lt; ngưỡng {qty(l.reorder_point)} {unitLabel(l.base_unit)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <Panel title="Thông tin phiếu xuất">
          <dl className="document-fields">
            <div><dt>Đơn bán nguồn</dt><dd><Link href={orderUrl(shipment.order_code)} className="text-link code">{shipment.order_code}</Link> <span className="secondary">· {orderLabels[shipment.order_status] ?? shipment.order_status}</span></dd></div>
            <div><dt>Invoice liên quan</dt><dd>{shipment.invoice_code ? <Link href={invoiceUrl(shipment.invoice_code)} className="text-link code">{shipment.invoice_code}</Link> : '—'}</dd></div>
            <div><dt>Khách hàng</dt><dd>{shipment.customer_name}</dd></div>
            <div><dt>Kênh bán</dt><dd>{channelLabel(shipment.channel)}{shipment.external_order_ref ? ` · ${shipment.external_order_ref}` : ''}</dd></div>
            <div><dt>Phương thức vận chuyển</dt><dd>{shipment.carrier_method}</dd></div>
            <div><dt>Mã vận chuyển</dt><dd className={shipment.tracking_code ? 'code' : 'secondary'}>{shipment.tracking_code ?? 'Không có'}</dd></div>
            <div><dt>Người bàn giao</dt><dd>{shipment.dispatched_by_name}</dd></div>
            <div><dt>Thời điểm bàn giao</dt><dd>{dateTime(shipment.dispatched_at)}</dd></div>
            {shipment.salesReturn && (
              <div>
                <dt>Phiếu trả hàng</dt>
                <dd>
                  <Link href={returnUrl(shipment.salesReturn.return_code)} className="text-link code">{shipment.salesReturn.return_code}</Link>
                  {' · '}
                  <span className="secondary">
                    Tốt {qty(shipment.salesReturn.total_sellable)}, hỏng {qty(shipment.salesReturn.total_damaged)} · {dateTime(shipment.salesReturn.created_at)}
                  </span>
                </dd>
              </div>
            )}
          </dl>
        </Panel>

        <Panel title="Hàng đã xuất theo dòng đơn bán" intro="Mỗi dòng phiếu xuất trỏ về đúng dòng bán nguồn.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Đơn vị đặt</th>
                <th scope="col">Đã xuất cơ sở</th>
                <th scope="col"><span className="sr-only">Nhật ký</span></th>
              </tr>
            </thead>
            <tbody>
              {shipment.lines.map(line => (
                <tr key={line.id}>
                  <th scope="row">
                    <Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link>
                    <small className="cell-sub">{line.product_name}</small>
                  </th>
                  <td data-label="Đơn vị đặt">{qty(line.input_qty)} {line.unit_name}</td>
                  <td data-label="Đã xuất cơ sở"><strong>{qty(line.shipped_base_qty)} {unitLabel(line.base_unit)}</strong></td>
                  <td className="open-cell"><Link href={`${skuUrl(line.sku)}#nhat-ky`} className="text-link">Xem nhật ký kho</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <Panel title="Biến động sổ kho của phiếu xuất" intro="Xuất kho ghi đồng thời biến động âm trên Tồn vật lý (H) và Đã giữ (R).">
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
              {shipment.movements.map(m => (
                <tr key={m.id}>
                  <th scope="row"><Link href={`${skuUrl(m.sku)}#nhat-ky`} className="text-link code">{m.sku}</Link></th>
                  <td data-label="Nghiệp vụ">{movementLabels[m.movement_type] ?? m.movement_type}<small className="cell-sub code">{m.movement_type}</small></td>
                  <td data-label="Loại số dư">{bucketLabels[m.balance_bucket]} <span className="code secondary">({m.balance_bucket})</span></td>
                  <td data-label="Biến động"><strong>{signed(m.qty_delta)} {unitLabel(m.base_unit)}</strong></td>
                  <td data-label="Ghi nhận">{dateTime(m.created_at)}<small className="cell-sub">{m.actor}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        {role === 'WAREHOUSE' && shipment.order_status === 'SHIPPED' && (
          <Panel title="Cập nhật giao hàng" intro="Đánh dấu giao thành công không thay đổi số dư tồn kho.">
            <div className="panel-body">
              <CompleteOrderButton orderId={shipment.sales_order_id} shipmentCode={shipment.shipment_code} />
            </div>
          </Panel>
        )}

        {canReturn && role === 'WAREHOUSE' && (
          <Panel
            title="Nhận trả hàng sau xuất (R1)"
            intro="Phân loại lượng hàng tốt nhập lại kho (H+) và hàng hoàn hỏng (D+) theo đúng dòng đã xuất. Tối đa một phiếu trả cho mỗi phiếu xuất."
          >
            <div className="panel-body">
              <CreateReturnForm
                shipmentId={shipment.id}
                lines={shipment.lines}
                submissionToken={submissionToken}
              />
            </div>
          </Panel>
        )}
      </div>
    </PrintableDocumentShell>
  );
}
