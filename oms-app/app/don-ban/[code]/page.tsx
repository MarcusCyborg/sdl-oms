import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { SalesOrderStepper } from '@/components/lifecycle-stepper';
import { NoticeBanner } from '@/components/notice-banner';
import {
  CancelOrderButton,
  CompleteOrderButton,
  ConfirmOrderButton,
  DispatchOrderForm,
  StartPackingButton,
} from '@/components/order-actions';
import { OrderForm } from '@/components/order-form';
import { ReplenishOrderButton } from '@/components/returns-damage-actions';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { getOrderFormOptions, getSalesOrder } from '@/lib/data';
import {
  bucketLabels,
  channelLabel,
  currency,
  damageUrl,
  dateTime,
  invoiceLabels,
  invoiceUrl,
  movementLabels,
  needsReorder,
  orderLabels,
  poCreateReservationShortageUrl,
  qty,
  returnUrl,
  shipmentUrl,
  signed,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

const noticeMap: Record<string, { variant: 'ok' | 'warn'; title: string; text: string }> = {
  saved: { variant: 'ok', title: 'Đã lưu đơn nháp', text: 'Đơn đang ở trạng thái Nháp (Draft), chưa giữ tồn và chưa cấp invoice.' },
  confirmed: { variant: 'ok', title: 'Đã xác nhận đơn hàng', text: 'Đã giữ tồn theo từng dòng hàng và phát hành invoice.' },
  packing: { variant: 'ok', title: 'Đã chuyển sang Đang soạn (Packing)', text: 'Kho có thể đối chiếu lượng giữ và tiến hành bàn giao vận chuyển.' },
  dispatched: { variant: 'ok', title: 'Đã bàn giao vận chuyển', text: 'Đã lập phiếu xuất kho và ghi giảm đồng thời tồn vật lý (H) và lượng giữ (R).' },
  'already-dispatched': { variant: 'warn', title: 'Đơn đã được bàn giao trước đó', text: 'Hệ thống giữ nguyên phiếu xuất hiện có và không trừ tồn lần hai.' },
  completed: { variant: 'ok', title: 'Đã đánh dấu giao thành công', text: 'Đơn chuyển sang Hoàn tất (Completed) và không thay đổi số dư tồn kho.' },
  cancelled: { variant: 'warn', title: 'Đã hủy đơn hàng', text: 'Đơn đã được hủy trước bàn giao.' },
  'already-cancelled': { variant: 'warn', title: 'Đơn đã được hủy trước đó', text: 'Hệ thống không nhả giữ lần hai và giữ nguyên lịch sử chứng từ.' },
  replenished: { variant: 'ok', title: 'Đã giữ bù đủ tồn cho đơn hàng', text: 'Toàn bộ dòng hàng đã đủ lượng giữ và sẵn sàng bàn giao; không cấp invoice mới.' },
  'replenished-partial': { variant: 'warn', title: 'Đã giữ bù một phần lượng thiếu', text: 'Một phần dòng vẫn còn thiếu giữ do hàng khả dụng chưa đủ; chưa thể bàn giao.' },
  'already-replenished': { variant: 'warn', title: 'Đơn đã giữ đủ tồn trước đó', text: 'Không giữ vượt nhu cầu từng dòng bán.' },
};

function orderStatusVariant(status: string): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'CONFIRMED' || status === 'SHIPPED' || status === 'COMPLETED') return 'ok';
  if (status === 'PACKING' || status === 'RETURNED') return 'warn';
  if (status === 'CANCELLED') return 'danger';
  return 'neutral';
}

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const [{ code }, query, role] = await Promise.all([params, searchParams, getRole()]);
  const order = await getSalesOrder(code);
  if (!order) notFound();

  const noticeKey = typeof query.notice === 'string' ? query.notice : undefined;
  const notice = noticeKey === 'cancelled'
    ? order.status === 'CANCELLED' ? {
      ...noticeMap.cancelled,
      text: order.invoice?.status === 'VOID'
        ? 'Lượng còn giữ đã được nhả về khả dụng; invoice gốc đã chuyển sang Void.'
        : 'Đơn chưa phát hành invoice.',
    } : undefined
    : noticeKey ? noticeMap[noticeKey] : undefined;
  const canEditDraft = role === 'SALES' && order.status === 'DRAFT';
  const formOptions = canEditDraft ? await getOrderFormOptions() : null;

  const reorderAlerts =
    order.status === 'SHIPPED' || order.status === 'COMPLETED'
      ? [
          ...new Map(
            order.lines
              .filter(l => needsReorder(l.on_hand_now, l.quarantine_now, l.reorder_point))
              .map(l => [l.sku, l]),
          ).values(),
        ]
      : [];

  return (
    <>
      <PageHead
        title={order.order_code}
        description={`${channelLabel(order.channel)}${order.external_order_ref ? ` · Mã sàn ${order.external_order_ref}` : ''} · ${order.customer_name}`}
        tag={<Status variant={orderStatusVariant(order.status)}>{orderLabels[order.status] ?? order.status}</Status>}
        back={{ href: '/don-ban', label: role === 'WAREHOUSE' ? 'Hàng chờ soạn' : 'Đơn bán' }}
      />

      <div className="detail-stack">
        {notice && (
          <NoticeBanner variant={notice.variant} title={notice.title}>
            {notice.text}
          </NoticeBanner>
        )}

        <SalesOrderStepper
          status={order.status}
          hasReservationShortage={order.reservationShortages.length > 0}
        />

        {order.status === 'DRAFT' && order.skuShortages.length > 0 && (
          <div className="banner banner-warn" role="alert">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Đơn nháp đang thiếu tồn khả dụng — chưa thể xác nhận toàn đơn</strong>
              <span>Đơn giữ nguyên trạng thái Nháp, không giữ hàng và chưa phát hành invoice:</span>
              <ul className="banner-list">
                {order.skuShortages.map(s => (
                  <li key={s.sku}>
                    <Link href={skuUrl(s.sku)} className="text-link code">{s.sku}</Link> ({s.name}): cần {qty(s.demanded)} {unitLabel(s.baseUnit)}, khả dụng {qty(s.available)} → <strong>thiếu {qty(s.shortage)} {unitLabel(s.baseUnit)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {order.reservationShortages.length > 0 && (
          <div className="banner banner-warn" role="alert">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Đơn đang thiếu giữ — bị chặn bàn giao vận chuyển</strong>
              <span>Một hoặc nhiều dòng bị nhả giữ do cách ly hàng hỏng trong kho. Invoice gốc vẫn giữ nguyên; chỉ được xuất khi mọi dòng đã giữ bù đủ:</span>
              <ul className="banner-list">
                {order.reservationShortages.map(s => {
                  const unit = unitLabel(s.baseUnit);
                  return (
                    <li key={s.lineId}>
                      <Link href={skuUrl(s.sku)} className="text-link code">{s.sku}</Link> (Dòng <span className="code">{s.lineId}</span>):
                      {' '}đã giữ {qty(s.reservedQty)}/{qty(s.baseQty)} {unit} → <strong>còn thiếu {qty(s.shortageQty)} {unit}</strong>
                      {s.causes.length > 0 && (
                        <>
                          {' '}· Nguyên nhân:{' '}
                          {s.causes.map((c, idx) => (
                            <span key={`${c.damage_code}-${idx}`}>
                              {idx > 0 ? ', ' : ''}
                              <Link href={damageUrl(c.damage_code)} className="text-link code">{c.damage_code}</Link> ({c.reason}, nhả {qty(c.released_qty)} {unit})
                            </span>
                          ))}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}

        {reorderAlerts.length > 0 && (
          <div className="banner banner-warn" role="status">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Cảnh báo dưới ngưỡng nhập sau xuất kho</strong>
              <ul className="banner-list">
                {reorderAlerts.map(l => {
                  const net = l.on_hand_now - l.quarantine_now;
                  return (
                    <li key={l.id}>
                      <Link href={skuUrl(l.sku)} className="text-link code">{l.sku}</Link>: H − Q = {qty(net)} {unitLabel(l.base_unit)} &lt; ngưỡng {qty(l.reorder_point)} {unitLabel(l.base_unit)}
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}

        <Panel title="Thông tin đơn bán & chứng từ">
          <dl className="document-fields">
            <div><dt>Khách hàng</dt><dd>{order.customer_name}</dd></div>
            <div><dt>Kênh &amp; tham chiếu</dt><dd>{channelLabel(order.channel)}{order.external_order_ref ? ` · ${order.external_order_ref}` : ''}</dd></div>
            <div><dt>Địa chỉ giao hàng</dt><dd>{order.ship_to_address}</dd></div>
            <div><dt>Địa chỉ xuất hóa đơn</dt><dd>{order.bill_to_address}</dd></div>
            <div><dt>Tổng tiền đơn</dt><dd><strong>{currency(order.total_amount)}</strong></dd></div>
            <div><dt>Người lập / Thời điểm</dt><dd>{order.created_by_name} · {dateTime(order.created_at)}</dd></div>
            <div>
              <dt>Invoice</dt>
              <dd>
                {order.invoice ? (
                  <>
                    <Link href={invoiceUrl(order.invoice.invoice_code)} className="text-link code">{order.invoice.invoice_code}</Link>
                    {' · '}
                    <Status variant={order.invoice.status === 'ISSUED' ? 'ok' : 'danger'}>{invoiceLabels[order.invoice.status] ?? order.invoice.status}</Status>
                    {' · '}
                    <strong>{currency(order.invoice.total_amount)}</strong>
                    {role !== 'WAREHOUSE' && (
                      <span className="inline-doc-links">
                        <Link href={`${invoiceUrl(order.invoice.invoice_code)}?preview=1`} className="text-link">In / PDF</Link>
                        <a href={`${invoiceUrl(order.invoice.invoice_code)}/xuat`} download className="text-link">Excel</a>
                      </span>
                    )}
                  </>
                ) : (
                  <span className="secondary">Chưa cấp invoice (chỉ lập khi xác nhận)</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Phiếu xuất kho</dt>
              <dd>
                {order.shipment ? (
                  <>
                    <Link href={shipmentUrl(order.shipment.shipment_code)} className="text-link code">{order.shipment.shipment_code}</Link>
                    {' · '}
                    <span>{order.shipment.carrier_method}</span>
                    {order.shipment.tracking_code && <span className="code secondary"> ({order.shipment.tracking_code})</span>}
                    <span className="inline-doc-links">
                      <Link href={`${shipmentUrl(order.shipment.shipment_code)}?preview=1`} className="text-link">In phiếu</Link>
                      <a href={`${shipmentUrl(order.shipment.shipment_code)}/xuat`} download className="text-link">Excel</a>
                    </span>
                  </>
                ) : (
                  <span className="secondary">Chưa có phiếu xuất</span>
                )}
              </dd>
            </div>
            {order.salesReturn && (
              <div>
                <dt>Phiếu trả hàng</dt>
                <dd>
                  <Link href={returnUrl(order.salesReturn.return_code)} className="text-link code">{order.salesReturn.return_code}</Link>
                  {' · '}
                  <span className="secondary">{dateTime(order.salesReturn.created_at)}</span>
                </dd>
              </div>
            )}
          </dl>
        </Panel>

        <Panel title="Dòng hàng & giữ tồn" intro="Số lượng quy đổi về đơn vị cơ sở và lượng giữ tương ứng của từng dòng.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Số đặt</th>
                <th scope="col">Quy đổi cơ sở</th>
                <th scope="col">Đơn giá</th>
                <th scope="col">Thành tiền</th>
                <th scope="col">Đang giữ</th>
                {order.status === 'DRAFT' && <th scope="col">Khả dụng SKU</th>}
              </tr>
            </thead>
            <tbody>
              {order.lines.map(line => {
                const base = unitLabel(line.base_unit);
                const lineSubtotal = Number(line.price_per_input_unit) * line.input_qty;
                const lineShortage = (order.status === 'CONFIRMED' || order.status === 'PACKING')
                  ? Math.max(0, line.base_qty - line.reserved_line_qty)
                  : 0;
                return (
                  <tr key={line.id}>
                    <th scope="row">
                      <Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link>
                      <small className="cell-sub">{line.product_name}</small>
                      <small className="cell-sub code">Dòng: {line.id}</small>
                    </th>
                    <td data-label="Số đặt">{qty(line.input_qty)} {line.unit_name}</td>
                    <td data-label="Quy đổi cơ sở"><strong>{qty(line.base_qty)} {base}</strong></td>
                    <td data-label="Đơn giá">{currency(line.price_per_input_unit)}</td>
                    <td data-label="Thành tiền"><strong>{currency(lineSubtotal)}</strong></td>
                    <td data-label="Đang giữ">
                      <strong className={line.reserved_line_qty > 0 ? 'positive' : 'secondary'}>
                        {qty(line.reserved_line_qty)} {base}
                      </strong>
                      {lineShortage > 0 && (
                        <small className="cell-sub warning-text">Thiếu {qty(lineShortage)} {base}</small>
                      )}
                    </td>
                    {order.status === 'DRAFT' && (
                      <td data-label="Khả dụng SKU">
                        {qty(line.available_now)} {base}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        {role === 'SALES' && order.status === 'DRAFT' && (
          <Panel title="Xác nhận đơn bán" intro="Hệ thống kiểm tra tồn khả dụng của toàn bộ dòng hàng trong một transaction.">
            <div className="panel-body">
              <ConfirmOrderButton orderId={order.id} />
            </div>
          </Panel>
        )}

        {canEditDraft && formOptions && (
          <Panel title="Chỉnh sửa đơn nháp" intro="Có thể điều chỉnh kênh, địa chỉ hoặc số lượng trước khi xác nhận.">
            <OrderForm
              customers={formOptions.customers}
              units={formOptions.units}
              initialOrder={{
                id: order.id,
                channel: order.channel,
                external_order_ref: order.external_order_ref,
                customer_id: order.customer_id,
                ship_to_address: order.ship_to_address,
                bill_to_address: order.bill_to_address,
                lines: order.lines.map(l => ({
                  product_unit_id: l.product_unit_id,
                  input_qty: l.input_qty,
                  price_per_input_unit: l.price_per_input_unit,
                })),
              }}
            />
          </Panel>
        )}

        {role === 'WAREHOUSE' && order.reservationShortages.length > 0 && (
          <Panel
            title="Giữ bù phần thiếu cho đơn"
            intro="Sau khi nhập hàng tốt vào kho (V > 0), Kho bấm giữ bù để bổ sung RESERVE / R+ theo từng dòng thiếu."
          >
            <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
              <ReplenishOrderButton orderId={order.id} />
              {order.reservationShortages.some(s => s.availableNow < s.shortageQty) && (
                <div className="inline-actions">
                  {order.reservationShortages
                    .filter(s => s.availableNow < s.shortageQty)
                    .map(s => (
                      <Link
                        key={s.lineId}
                        href={poCreateReservationShortageUrl({ orderCode: order.order_code, sku: s.sku, lineId: s.lineId })}
                        className="text-link"
                      >
                        Đề nghị mua bù {s.sku}
                      </Link>
                    ))}
                </div>
              )}
            </div>
          </Panel>
        )}

        {role === 'WAREHOUSE' && order.status === 'CONFIRMED' && (
          <Panel title="Soạn hàng tại kho" intro="Chuyển đơn sang Đang soạn (Packing) trước khi bàn giao vận chuyển.">
            <div className="panel-body">
              <StartPackingButton orderId={order.id} />
            </div>
          </Panel>
        )}

        {role === 'WAREHOUSE' && order.status === 'PACKING' && (
          <Panel title="Bàn giao vận chuyển" intro="Kiểm đủ lượng giữ từng dòng, lập phiếu xuất và trừ đồng thời H và R.">
            <div className="panel-body">
              <DispatchOrderForm orderId={order.id} />
            </div>
          </Panel>
        )}

        {role === 'WAREHOUSE' && order.status === 'SHIPPED' && (
          <Panel title="Xác nhận giao thành công" intro="Chuyển trạng thái Hoàn tất (Completed) và giữ nguyên số dư tồn kho.">
            <div className="panel-body">
              <CompleteOrderButton orderId={order.id} />
            </div>
          </Panel>
        )}

        {role === 'SALES' && ['DRAFT', 'CONFIRMED', 'PACKING'].includes(order.status) && (
          <Panel title="Hủy đơn trước xuất" intro="Hủy đơn khi khách hủy hoặc dừng giao trước khi Kho bàn giao vận chuyển.">
            <div className="panel-body">
              <CancelOrderButton orderId={order.id} status={order.status} />
            </div>
          </Panel>
        )}

        <Panel title="Biến động sổ kho của đơn" intro="Các dòng nhật ký giữ hàng và xuất kho gắn với đơn hoặc phiếu xuất.">
          {order.movements.length === 0 ? (
            <Empty title="Chưa có biến động tồn kho" text="Đơn nháp chưa giữ tồn nên chưa phát sinh dòng nhật ký kho." />
          ) : (
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Nghiệp vụ</th>
                  <th scope="col">Loại số dư</th>
                  <th scope="col">Chứng từ</th>
                  <th scope="col">Biến động</th>
                  <th scope="col">Ghi nhận</th>
                </tr>
              </thead>
              <tbody>
                {order.movements.map(m => (
                  <tr key={m.id}>
                    <th scope="row"><Link href={`${skuUrl(m.sku)}#nhat-ky`} className="text-link code">{m.sku}</Link></th>
                    <td data-label="Nghiệp vụ">{movementLabels[m.movement_type] ?? m.movement_type}<small className="cell-sub code">{m.movement_type}</small></td>
                    <td data-label="Loại số dư">{bucketLabels[m.balance_bucket]} <span className="code secondary">({m.balance_bucket})</span></td>
                    <td data-label="Chứng từ">
                      {m.ref_type === 'SHIPMENT' ? (
                        <Link href={shipmentUrl(m.ref_code)} className="text-link code">{m.ref_code}</Link>
                      ) : m.ref_type === 'DAMAGE_RECORD' && m.ref_code ? (
                        <Link href={damageUrl(m.ref_code)} className="text-link code">{m.ref_code}</Link>
                      ) : m.ref_type === 'SALES_RETURN' && m.ref_code ? (
                        <Link href={returnUrl(m.ref_code)} className="text-link code">{m.ref_code}</Link>
                      ) : (
                        <span className="code">{m.ref_code}</span>
                      )}
                      {m.sales_order_item_id && <small className="cell-sub code">Dòng: {m.sales_order_item_id}</small>}
                    </td>
                    <td data-label="Biến động"><strong className={m.qty_delta > 0 ? 'positive' : ''}>{signed(m.qty_delta)} {unitLabel(m.base_unit)}</strong></td>
                    <td data-label="Ghi nhận">{dateTime(m.created_at)}<small className="cell-sub">{m.actor}</small></td>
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
