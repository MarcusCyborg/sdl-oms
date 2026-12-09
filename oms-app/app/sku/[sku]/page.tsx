import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Plus, TriangleAlert } from 'lucide-react';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { getProduct } from '@/lib/data';
import {
  bucketLabels,
  channelLabel,
  currency,
  dateTime,
  invoiceLabels,
  invoiceUrl,
  movementLabels,
  needsReorder,
  orderLabels,
  orderUrl,
  poCreateUrl,
  poStatusLabel,
  poStatusVariant,
  poUrl,
  qty,
  receiptUrl,
  shipmentUrl,
  signed,
  unitLabel,
} from '@/lib/format';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

const buckets = [
  { key: 'ON_HAND', prop: 'on_hand', symbol: 'H' },
  { key: 'RESERVED', prop: 'reserved', symbol: 'R' },
  { key: 'QUARANTINE', prop: 'quarantine', symbol: 'Q' },
  { key: 'RETURNED_DAMAGED', prop: 'returned_damaged', symbol: 'D' },
] as const;

export default async function ProductPage({ params }: { params: Promise<{ sku: string }> }) {
  const { sku } = await params;
  const [product, role] = await Promise.all([getProduct(sku), getRole()]);
  if (!product) notFound();
  const unit = unitLabel(product.base_unit);
  const quantity = (value: number) => `${qty(value)} ${unit}`;
  const journal = { ON_HAND: 0, RESERVED: 0, QUARANTINE: 0, RETURNED_DAMAGED: 0 };
  for (const item of product.movements) journal[item.balance_bucket] += item.qty_delta;
  const reorderWarning = needsReorder(product.on_hand, product.quarantine, product.reorder_point);

  return <>
    <PageHead
      title={product.name}
      description={`Đơn vị cơ sở: ${unit}`}
      tag={<span className="sku-tag code">{product.sku}</span>}
      back={{ href: '/', label: roles[role].nav }}
      action={
        role === 'WAREHOUSE' ? (
          <Link href={`${poCreateUrl}?sku=${encodeURIComponent(product.sku)}${reorderWarning ? '&reason=reorder' : ''}`} className="btn btn-primary">
            <Plus size={16} aria-hidden="true" />
            Đề nghị mua (PO)
          </Link>
        ) : undefined
      }
    />
    <div className="detail-stack">
      {reorderWarning && (
        <div className="banner banner-warn" role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Cảnh báo dưới ngưỡng nhập</strong>
            <span>Tồn thực tế chưa cách ly H − Q = {quantity(product.on_hand - product.quarantine)} thấp hơn ngưỡng {quantity(product.reorder_point)}.</span>
          </div>
        </div>
      )}

      <Panel title="Số dư và khả dụng" intro="Khả dụng = tồn vật lý − đã giữ − cách ly. Hàng đang về được theo dõi riêng.">
        <dl className="metric-band">
          <div><dt>Khả dụng</dt><dd className="positive">{quantity(product.available)}</dd></div>
          <div><dt>Đang về</dt><dd>{quantity(product.incoming)}</dd></div>
          {role === 'SALES' && product.price !== null ? <div><dt>Đơn giá / {unit}</dt><dd>{currency(product.price)}</dd></div> : <div><dt>Ngưỡng nhập</dt><dd>{quantity(product.reorder_point)}</dd></div>}
        </dl>
      </Panel>

      <Panel title="Đối chiếu sổ kho" intro="So sánh số dư lưu với tổng biến động đã ghi theo từng loại tồn."
        action={<Status variant={product.mismatch ? 'warn' : 'ok'}>{product.mismatch ? 'Có chênh lệch' : 'Khớp sổ'}</Status>}>
        <table className="data-table stack-table"><thead><tr><th scope="col">Loại số dư</th><th scope="col">Số dư</th><th scope="col">Tổng nhật ký</th><th scope="col">Chênh lệch</th></tr></thead>
          <tbody>{buckets.map(item => <tr key={item.key}>
            <th scope="row">{bucketLabels[item.key]} <span className="secondary">({item.symbol})</span></th>
            <td data-label="Số dư"><strong>{quantity(product[item.prop])}</strong></td>
            <td data-label="Tổng nhật ký">{quantity(journal[item.key])}</td>
            <td data-label="Chênh lệch" className={product[item.prop] === journal[item.key] ? 'secondary' : 'warning-text'}>{signed(product[item.prop] - journal[item.key])} {unit}</td>
          </tr>)}</tbody>
        </table>
      </Panel>

      <div id="nhat-ky">
        <Panel title="Nhật ký kho" intro="Lần từ mỗi biến động đến chứng từ đã ghi nhận.">
          {product.movements.length === 0 ? <Empty title="Chưa có biến động" text="Các lượt nhập và thay đổi tồn đã ghi sẽ xuất hiện tại đây." /> :
          <><table className="data-table stack-table"><thead><tr><th scope="col">Nghiệp vụ</th><th scope="col">Chứng từ</th><th scope="col">Biến động</th><th scope="col">Ghi nhận</th></tr></thead>
            <tbody>{product.movements.map(movement => {
              const label = movementLabels[movement.movement_type] ?? movement.movement_type;
              let docLink = <span className="secondary">—</span>;
              if (movement.ref_type === 'GOODS_RECEIPT' && movement.receipt_code) {
                docLink = <Link className="text-link code" href={receiptUrl(movement.receipt_code)}>{movement.receipt_code}</Link>;
              } else if (movement.ref_type === 'SALES_ORDER' && movement.order_code) {
                docLink = <Link className="text-link code" href={orderUrl(movement.order_code)}>{movement.order_code}</Link>;
              } else if (movement.ref_type === 'SHIPMENT' && movement.shipment_code) {
                docLink = <Link className="text-link code" href={shipmentUrl(movement.shipment_code)}>{movement.shipment_code}</Link>;
              }
              return <tr key={movement.id}>
                <th scope="row">{label}<small className="cell-sub code">{movement.movement_type} / {movement.balance_bucket}</small></th>
                <td data-label="Chứng từ">{docLink}</td>
                <td data-label="Biến động"><strong className={movement.qty_delta > 0 ? 'positive' : ''}>{signed(movement.qty_delta)} {unit}</strong></td>
                <td data-label="Ghi nhận">{dateTime(movement.created_at)}<small className="cell-sub">{movement.actor}</small></td>
              </tr>;
            })}</tbody>
          </table><div className="panel-foot">{qty(product.movements.length)} dòng nhật ký</div></>}
        </Panel>
      </div>

      <Panel title="Đơn bán, giữ hàng & phiếu xuất liên quan" intro="Truy vết từ SKU đến đơn bán, lượng đang giữ, invoice và phiếu xuất.">
        {product.orderLinks.length === 0 ? (
          <Empty title="Chưa có đơn bán liên quan" text="Đơn bán, dòng giữ và phiếu xuất của SKU này sẽ xuất hiện tại đây." />
        ) : (
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Đơn bán</th>
                <th scope="col">Kênh / Khách</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Số lượng đơn</th>
                <th scope="col">Đang giữ</th>
                <th scope="col">Invoice</th>
                <th scope="col">Phiếu xuất</th>
              </tr>
            </thead>
            <tbody>
              {product.orderLinks.map(link => (
                <tr key={link.order_code}>
                  <th scope="row"><Link href={orderUrl(link.order_code)} className="text-link code">{link.order_code}</Link></th>
                  <td data-label="Kênh / Khách">{channelLabel(link.channel)} · {link.customer_name}</td>
                  <td data-label="Trạng thái"><Status variant={link.status === 'DRAFT' ? 'neutral' : 'ok'}>{orderLabels[link.status] ?? link.status}</Status></td>
                  <td data-label="Số lượng đơn">{quantity(link.line_base_qty)}</td>
                  <td data-label="Đang giữ"><strong>{quantity(link.reserved_line_qty)}</strong></td>
                  <td data-label="Invoice">
                    {link.invoice_code ? (
                      <>
                        <Link href={invoiceUrl(link.invoice_code)} className="text-link code">{link.invoice_code}</Link>
                        {link.invoice_status && <small className="cell-sub">{invoiceLabels[link.invoice_status] ?? link.invoice_status}</small>}
                      </>
                    ) : '—'}
                  </td>
                  <td data-label="Phiếu xuất">{link.shipment_code ? <Link href={shipmentUrl(link.shipment_code)} className="text-link code">{link.shipment_code}</Link> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      {product.purchaseLinks.length > 0 && (
        <Panel title="Đơn mua hàng (PO) liên quan" intro="Theo dõi tiến độ đặt, nhận và lượng đang về của SKU qua từng đơn mua.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Mã PO</th>
                <th scope="col">Nhà cung cấp</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Đã đặt</th>
                <th scope="col">Đã nhận</th>
                <th scope="col">Chưa giao</th>
                <th scope="col">Đang về</th>
              </tr>
            </thead>
            <tbody>
              {product.purchaseLinks.map(po => (
                <tr key={po.po_code}>
                  <th scope="row"><Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link></th>
                  <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                  <td data-label="Trạng thái">
                    <Status variant={poStatusVariant(po.status, po.approved_by, po.sent_at)}>
                      {poStatusLabel(po.status, po.approved_by, po.sent_at)}
                    </Status>
                  </td>
                  <td data-label="Đã đặt">{quantity(po.ordered_qty)}</td>
                  <td data-label="Đã nhận">{quantity(po.received_qty)}</td>
                  <td data-label="Chưa giao">{quantity(po.undelivered_qty)}</td>
                  <td data-label="Đang về">{quantity(po.incoming_qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {role === 'SALES' && <Panel title="Quy cách bán"><table className="data-table stack-table"><thead><tr><th scope="col">Đơn vị bán</th><th scope="col">Quy đổi</th><th scope="col">Đơn giá</th></tr></thead>
        <tbody>{product.units.map(item => <tr key={item.unit_name}><th scope="row">{item.unit_name}</th><td data-label="Quy đổi">{quantity(item.base_qty_per_unit)}</td><td data-label="Đơn giá">{currency(item.catalogue_price)}</td></tr>)}</tbody>
      </table></Panel>}
    </div>
  </>;
}
