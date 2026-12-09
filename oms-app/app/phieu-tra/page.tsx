import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { listDispatchedOrders, listSalesReturns } from '@/lib/data';
import {
  damageListUrl,
  dateTime,
  orderLabels,
  orderUrl,
  qty,
  returnUrl,
  shipmentUrl,
} from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function SalesReturnsPage() {
  const [role, returns, dispatchedOrders] = await Promise.all([
    getRole(),
    listSalesReturns(),
    listDispatchedOrders(),
  ]);
  const eligibleShipments = dispatchedOrders.filter(o => (o.status === 'SHIPPED' || o.status === 'COMPLETED') && o.shipment_code && !o.return_code);

  return (
    <>
      <PageHead
        title="Phiếu trả hàng sau xuất (R1 / R2)"
        description="Danh sách phiếu trả hàng đã ghi nhận và các phiếu xuất đủ điều kiện nhận trả."
        back={{ href: damageListUrl, label: 'Hàng hỏng & trả hàng' }}
      />

      <div className="detail-stack">
        <Panel title="Danh sách phiếu trả hàng" intro="Tối đa một phiếu trả cho mỗi phiếu xuất; invoice gốc giữ nguyên.">
          {returns.length === 0 ? (
            <Empty
              kind="orders"
              title="Chưa có phiếu trả hàng"
              text="Kho mở chi tiết phiếu xuất của đơn Đã xuất / Hoàn tất để lập phiếu trả."
            >
              <Link href="/don-ban" className="text-link">Mở danh sách đơn bán</Link>
            </Empty>
          ) : (
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã phiếu trả</th>
                  <th scope="col">Phiếu xuất</th>
                  <th scope="col">Đơn bán</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Tốt nhập lại</th>
                  <th scope="col">Hoàn hỏng</th>
                  <th scope="col">Khu hoàn hỏng</th>
                  <th scope="col">Ngày nhận</th>
                  <th scope="col"><span className="sr-only">Chi tiết</span></th>
                </tr>
              </thead>
              <tbody>
                {returns.map(r => (
                  <tr key={r.id}>
                    <th scope="row"><Link href={returnUrl(r.return_code)} className="text-link code">{r.return_code}</Link></th>
                    <td data-label="Phiếu xuất"><Link href={shipmentUrl(r.shipment_code)} className="text-link code">{r.shipment_code}</Link></td>
                    <td data-label="Đơn bán"><Link href={orderUrl(r.order_code)} className="text-link code">{r.order_code}</Link></td>
                    <td data-label="Khách hàng">{r.customer_name}</td>
                    <td data-label="Tốt nhập lại"><strong className="positive">{qty(r.total_sellable)}</strong></td>
                    <td data-label="Hoàn hỏng"><strong>{qty(r.total_damaged)}</strong></td>
                    <td data-label="Khu hoàn hỏng">
                      {r.total_damaged === 0 ? (
                        <Status variant="neutral">Không có hỏng</Status>
                      ) : r.damaged_written_off_at ? (
                        <Status variant="ok">Đã tất toán</Status>
                      ) : (
                        <Status variant="warn">Chờ Quản lý hủy</Status>
                      )}
                    </td>
                    <td data-label="Ngày nhận">{dateTime(r.created_at)}</td>
                    <td className="open-cell"><Link href={returnUrl(r.return_code)} className="row-link" aria-label={`Xem ${r.return_code}`}><span className="mobile-only">Chi tiết</span><ArrowRight size={17} aria-hidden="true" /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        {role === 'WAREHOUSE' && eligibleShipments.length > 0 && (
          <Panel title="Phiếu xuất có thể nhận trả" intro="Chọn phiếu xuất để mở form nhận trả hàng sau bàn giao.">
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Phiếu xuất</th>
                  <th scope="col">Đơn bán</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col"><span className="sr-only">Mở</span></th>
                </tr>
              </thead>
              <tbody>
                {eligibleShipments.map(o => (
                  <tr key={o.id}>
                    <th scope="row"><Link href={shipmentUrl(o.shipment_code!)} className="text-link code">{o.shipment_code}</Link></th>
                    <td data-label="Đơn bán"><Link href={orderUrl(o.order_code)} className="text-link code">{o.order_code}</Link></td>
                    <td data-label="Khách hàng">{o.customer}</td>
                    <td data-label="Trạng thái"><Status variant="ok">{orderLabels[o.status] ?? o.status}</Status></td>
                    <td className="open-cell"><Link href={shipmentUrl(o.shipment_code!)} className="text-link">Mở phiếu xuất</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>
    </>
  );
}
