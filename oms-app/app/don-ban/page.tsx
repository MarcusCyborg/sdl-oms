import Link from 'next/link';
import { ArrowRight, Plus } from 'lucide-react';
import { OrdersTablePanel } from '@/components/orders-table-panel';
import { SectionTabsContainer, type TabItem } from '@/components/section-tabs';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { listDispatchedOrders, listOrders, listShortageDrafts } from '@/lib/data';
import { channelLabel, orderLabels, orderUrl, poCreateUrl, qty, returnUrl, shipmentUrl, unitLabel } from '@/lib/format';
import { getRole } from '@/lib/session';

function statusVariant(status: string): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'CONFIRMED' || status === 'SHIPPED' || status === 'COMPLETED') return 'ok';
  if (status === 'PACKING' || status === 'RETURNED') return 'warn';
  if (status === 'CANCELLED') return 'danger';
  return 'neutral';
}

export default async function OrdersPage() {
  const role = await getRole();
  const warehouse = role === 'WAREHOUSE';
  const sales = role === 'SALES';
  const [orders, shortageDrafts, dispatchedOrders] = await Promise.all([
    listOrders(role),
    listShortageDrafts(),
    warehouse ? listDispatchedOrders() : Promise.resolve([]),
  ]);

  const mainOrdersNode = (
    <OrdersTablePanel
      title={warehouse ? 'Đơn cần soạn' : 'Danh sách đơn bán'}
      orders={orders}
      emptyState={
        <Empty
          kind="orders"
          title={warehouse ? 'Chưa có đơn chờ soạn' : 'Chưa có đơn bán'}
          text={warehouse ? 'Đơn đã xác nhận sẽ xuất hiện tại đây. Bạn có thể quay lại xem tồn vật lý trong lúc chờ.' : 'Đơn bán sẽ xuất hiện tại đây khi được ghi nhận. Bạn vẫn có thể tra sản phẩm, giá và lượng khả dụng.'}
        >
          <Link href="/" className="text-link">{warehouse ? 'Xem tồn vật lý' : role === 'SALES' ? 'Mở catalogue' : 'Đối chiếu tồn kho'}</Link>
        </Empty>
      }
    />
  );

  const shortageNode = shortageDrafts.length > 0 ? (
    <Panel title="Đơn nháp đang thiếu hàng" intro="Các đơn Draft có tổng nhu cầu vượt quá tồn khả dụng hiện tại (hiển thị cho cả Sales và Kho).">
      <table className="data-table stack-table">
        <thead>
          <tr>
            <th scope="col">Mã đơn</th>
            <th scope="col">Kênh</th>
            <th scope="col">SKU</th>
            <th scope="col">Nhu cầu</th>
            <th scope="col">Khả dụng</th>
            <th scope="col">Thiếu</th>
            <th scope="col">Đang về</th>
            {warehouse && <th scope="col"><span className="sr-only">Mua bù</span></th>}
          </tr>
        </thead>
        <tbody>
          {shortageDrafts.map(row => {
            const unit = unitLabel(row.base_unit);
            return (
              <tr key={`${row.order_code}-${row.sku}`}>
                <th scope="row">
                  <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                  {row.external_order_ref && <small className="cell-sub code">Sàn: {row.external_order_ref}</small>}
                </th>
                <td data-label="Kênh">{channelLabel(row.channel)}</td>
                <td data-label="SKU"><span className="code">{row.sku}</span><small className="cell-sub">{row.product_name}</small></td>
                <td data-label="Nhu cầu">{qty(row.demanded)} {unit}</td>
                <td data-label="Khả dụng">{qty(row.available)} {unit}</td>
                <td data-label="Thiếu"><Status variant="warn">Thiếu {qty(row.shortage)} {unit}</Status></td>
                <td data-label="Đang về">{qty(row.incoming)} {unit}</td>
                {warehouse && (
                  <td className="open-cell">
                    <Link
                      href={`${poCreateUrl}?sku=${encodeURIComponent(row.sku)}&order=${encodeURIComponent(row.order_code)}&reason=shortage`}
                      className="text-link"
                    >
                      Đề nghị mua bù
                    </Link>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  ) : null;

  const dispatchedNode = warehouse && dispatchedOrders.length > 0 ? (
    <Panel title="Đã bàn giao / hoàn tất / đã trả" intro="Tra phiếu xuất kho, đánh dấu giao thành công hoặc mở phiếu xuất để ghi trả hàng.">
      <table className="data-table stack-table">
        <thead>
          <tr>
            <th scope="col">Mã đơn</th>
            <th scope="col">Khách hàng</th>
            <th scope="col">Trạng thái</th>
            <th scope="col">Phiếu xuất / Trả</th>
            <th scope="col"><span className="sr-only">Chi tiết</span></th>
          </tr>
        </thead>
        <tbody>
          {dispatchedOrders.map(order => (
            <tr key={order.order_code}>
              <th scope="row"><Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link></th>
              <td data-label="Khách hàng">{order.customer}</td>
              <td data-label="Trạng thái"><Status variant={statusVariant(order.status)}>{orderLabels[order.status] ?? order.status}</Status></td>
              <td data-label="Phiếu xuất / Trả">
                <div className="inline-actions">
                  {order.shipment_code ? <Link href={shipmentUrl(order.shipment_code)} className="text-link code">{order.shipment_code}</Link> : <span className="secondary">—</span>}
                  {order.return_code && <Link href={returnUrl(order.return_code)} className="text-link code">{order.return_code}</Link>}
                </div>
              </td>
              <td className="open-cell"><Link href={order.shipment_code ? shipmentUrl(order.shipment_code) : orderUrl(order.order_code)} className="row-link" aria-label={`Mở phiếu ${order.shipment_code ?? order.order_code}`}><span className="mobile-only">Mở</span><ArrowRight size={17} aria-hidden="true" /></Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  ) : null;

  const sections = [
    { id: 'main', node: mainOrdersNode },
    ...(shortageNode ? [{ id: 'shortage', node: shortageNode }] : []),
    ...(dispatchedNode ? [{ id: 'dispatched', node: dispatchedNode }] : []),
  ];

  const tabs: TabItem[] = [
    { id: 'all', label: 'Tất cả nhóm' },
    { id: 'main', label: warehouse ? 'Đơn chờ soạn' : 'Đơn bán chính', count: orders.length },
    ...(shortageNode ? [{ id: 'shortage', label: 'Nháp thiếu hàng', count: shortageDrafts.length, tone: 'warn' as const }] : []),
    ...(dispatchedNode ? [{ id: 'dispatched', label: 'Đã bàn giao / trả', count: dispatchedOrders.length, tone: 'ok' as const }] : []),
  ];

  return <>
    <PageHead
      title={warehouse ? 'Hàng chờ soạn' : 'Đơn bán'}
      description={warehouse ? 'Theo dõi đơn đã xác nhận và đơn đang soạn.' : 'Theo dõi đơn bán sỉ và đơn sàn trong cùng danh sách.'}
      action={sales ? <Link href="/don-ban/tao" className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đơn bán</Link> : undefined}
    />
    <div className="detail-stack">
      <SectionTabsContainer tabs={tabs} sections={sections} ariaLabel="Chuyển nhóm màn hình đơn bán" />
    </div>
  </>;
}
