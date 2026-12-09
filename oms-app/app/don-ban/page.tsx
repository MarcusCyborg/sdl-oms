import Link from 'next/link';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { listOrders } from '@/lib/data';
import { dateTime, orderLabels } from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function OrdersPage() {
  const role = await getRole();
  const warehouse = role === 'WAREHOUSE';
  const orders = await listOrders(role);
  return <><PageHead title={warehouse ? 'Hàng chờ soạn' : 'Đơn bán'} description={warehouse ? 'Theo dõi đơn đã xác nhận và đơn đang soạn.' : 'Theo dõi đơn bán sỉ và đơn sàn trong cùng danh sách.'} />
    <Panel title={warehouse ? 'Đơn cần soạn' : 'Danh sách đơn bán'}>
      {orders.length === 0 ? <Empty kind="orders" title={warehouse ? 'Chưa có đơn chờ soạn' : 'Chưa có đơn bán'}
        text={warehouse ? 'Đơn đã xác nhận sẽ xuất hiện tại đây. Bạn có thể quay lại xem tồn vật lý trong lúc chờ.' : 'Đơn bán sẽ xuất hiện tại đây khi được ghi nhận. Bạn vẫn có thể tra sản phẩm, giá và lượng khả dụng.'}>
        <Link href="/" className="text-link">{warehouse ? 'Xem tồn vật lý' : role === 'SALES' ? 'Mở catalogue' : 'Đối chiếu tồn kho'}</Link>
      </Empty> : <table className="data-table stack-table"><thead><tr><th scope="col">Mã đơn</th><th scope="col">Khách hàng</th><th scope="col">Kênh</th><th scope="col">Trạng thái</th><th scope="col">Ngày tạo</th></tr></thead>
        <tbody>{orders.map(order => <tr key={order.order_code}><th scope="row" className="code">{order.order_code}</th><td data-label="Khách hàng">{order.customer}</td>
          <td data-label="Kênh">{order.channel === 'WHOLESALE' ? 'Bán sỉ' : 'Đơn sàn'}</td><td data-label="Trạng thái"><Status variant="neutral">{orderLabels[order.status]}</Status></td><td data-label="Ngày tạo">{dateTime(order.created_at)}</td></tr>)}</tbody></table>}
    </Panel></>;
}
