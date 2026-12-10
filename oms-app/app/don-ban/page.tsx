import Link from 'next/link';
import { ArrowLeft, ArrowRight, Download, Plus } from 'lucide-react';
import { OrdersTablePanel } from '@/components/orders-table-panel';
import { SectionTabsContainer, type TabItem } from '@/components/section-tabs';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { listDispatchedOrders, listOrders, listShortageDrafts } from '@/lib/data';
import {
  channelLabel,
  currency,
  dateTime,
  invoiceUrl,
  orderLabels,
  orderUrl,
  poCreateUrl,
  qty,
  returnUrl,
  shipmentUrl,
  unitLabel,
} from '@/lib/format';
import type { SalesOrderQueueKind } from '@/lib/reporting/queries';
import { listSalesOrderQueuePageServer } from '@/lib/reporting/server';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

function statusVariant(status: string): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'CONFIRMED' || status === 'SHIPPED' || status === 'COMPLETED') return 'ok';
  if (status === 'PACKING' || status === 'RETURNED') return 'warn';
  if (status === 'CANCELLED') return 'danger';
  return 'neutral';
}

const QUEUE_META: Record<SalesOrderQueueKind, { title: string; intro: string; emptyText: string }> = {
  'ready-drafts': {
    title: 'Đơn nháp đủ tồn — sẵn sàng xác nhận',
    intro: 'Danh sách đầy đủ các đơn nháp hiện đủ khả dụng cho toàn bộ dòng hàng.',
    emptyText: 'Hiện không có đơn nháp nào đủ tồn để xác nhận.',
  },
  'shortage-drafts': {
    title: 'Đơn nháp thiếu hàng',
    intro: 'Các đơn nháp có ít nhất một SKU vượt quá tồn khả dụng hiện tại.',
    emptyText: 'Hiện không có đơn nháp nào bị thiếu tồn khả dụng.',
  },
  blocked: {
    title: 'Đơn bán thiếu giữ — chặn bàn giao',
    intro: 'Đơn đã xác nhận hoặc đang soạn nhưng bị nhả giữ do cách ly hàng hỏng.',
    emptyText: 'Hiện không có đơn bán nào bị thiếu giữ.',
  },
  today: {
    title: 'Đơn bán lập hôm nay (giờ Việt Nam)',
    intro: 'Tất cả đơn bán được tạo trong ngày hôm nay tính theo múi giờ Asia/Ho_Chi_Minh.',
    emptyText: 'Hôm nay chưa có đơn bán mới nào.',
  },
  'to-pack': {
    title: 'Đơn chờ soạn (đủ giữ)',
    intro: 'Các đơn Đã xác nhận đã giữ đủ tồn, chờ Kho chuyển sang Đang soạn.',
    emptyText: 'Hiện không có đơn nào chờ soạn.',
  },
  'ready-dispatch': {
    title: 'Đơn đang soạn — sẵn sàng bàn giao',
    intro: 'Các đơn Đang soạn (Packing) đủ giữ, sẵn sàng xuất kho bàn giao.',
    emptyText: 'Hiện không có đơn nào sẵn sàng bàn giao.',
  },
};

const VALID_QUEUES = new Set<SalesOrderQueueKind>(Object.keys(QUEUE_META) as SalesOrderQueueKind[]);

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ queue?: string | string[]; page?: string | string[] }>;
}) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const warehouse = role === 'WAREHOUSE';
  const sales = role === 'SALES';
  const rawQueue = typeof params.queue === 'string' ? params.queue.trim() : '';
  const activeQueue = VALID_QUEUES.has(rawQueue as SalesOrderQueueKind)
    ? (rawQueue as SalesOrderQueueKind)
    : null;
  const parsedPage = typeof params.page === 'string' ? Number.parseInt(params.page, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  if (activeQueue) {
    const queueData = await listSalesOrderQueuePageServer({
      queue: activeQueue,
      role,
      page,
      pageSize: 20,
    });
    const meta = QUEUE_META[activeQueue];
    const totalPages = Math.max(1, Math.ceil(queueData.total / queueData.pageSize));
    const startIndex = queueData.total === 0 ? 0 : (queueData.page - 1) * queueData.pageSize + 1;
    const endIndex = Math.min(queueData.total, queueData.page * queueData.pageSize);

    return (
      <>
        <PageHead
          title={meta.title}
          description={meta.intro}
          back={{ href: '/', label: sales ? 'Tổng quan bán hàng' : 'Tổng quan công việc' }}
          action={
            <div className="inline-actions">
              <a href={`/don-ban/xuat?queue=${encodeURIComponent(activeQueue)}`} download className="btn btn-secondary">
                <Download size={16} aria-hidden="true" />
                Xuất Excel (.xlsx)
              </a>
              <Link href="/don-ban" className="btn btn-secondary">Xem toàn bộ đơn bán</Link>
              {sales && (
                <Link href="/don-ban/tao" className="btn btn-primary">
                  <Plus size={16} aria-hidden="true" />
                  Tạo đơn bán
                </Link>
              )}
            </div>
          }
        />
        <div className="detail-stack">
          <Panel
            title={`Kết quả đã lọc (${qty(queueData.total)} đơn)`}
            intro={
              queueData.total > 0
                ? `Hiển thị ${qty(startIndex)}–${qty(endIndex)} trên tổng ${qty(queueData.total)} đơn.`
                : undefined
            }
          >
            {queueData.rows.length === 0 ? (
              <Empty kind="orders" title="Không có đơn trong hàng đợi" text={meta.emptyText}>
                <Link href="/don-ban" className="text-link">Mở danh sách đơn bán đầy đủ</Link>
              </Empty>
            ) : (
              <>
                <table className="data-table stack-table">
                  <thead>
                    <tr>
                      <th scope="col">Mã đơn</th>
                      <th scope="col">Khách hàng</th>
                      <th scope="col">Kênh</th>
                      <th scope="col">Trạng thái</th>
                      {!warehouse && <th scope="col">Tổng tiền</th>}
                      <th scope="col">Chứng từ / Chi tiết</th>
                      <th scope="col">Thời điểm lập</th>
                      <th scope="col"><span className="sr-only">Mở đơn</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueData.rows.map(order => (
                      <tr key={order.id}>
                        <th scope="row">
                          <Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link>
                          {order.external_order_ref && <small className="cell-sub code">Sàn: {order.external_order_ref}</small>}
                        </th>
                        <td data-label="Khách hàng">{order.customer}</td>
                        <td data-label="Kênh">{channelLabel(order.channel)}</td>
                        <td data-label="Trạng thái">
                          <Status variant={statusVariant(order.status)}>{orderLabels[order.status] ?? order.status}</Status>
                          {order.shortage_summary && (
                            <small className="cell-sub warning-text">{order.shortage_summary}</small>
                          )}
                        </td>
                        {!warehouse && (
                          <td data-label="Tổng tiền">
                            <strong>{order.total_amount !== null ? currency(order.total_amount) : '—'}</strong>
                          </td>
                        )}
                        <td data-label="Chứng từ / Chi tiết">
                          <div className="inline-actions">
                            {order.invoice_code ? (
                              <Link href={invoiceUrl(order.invoice_code)} className="text-link code">{order.invoice_code}</Link>
                            ) : (
                              <span className="secondary">—</span>
                            )}
                            {order.shipment_code && (
                              <Link href={shipmentUrl(order.shipment_code)} className="text-link code">{order.shipment_code}</Link>
                            )}
                          </div>
                        </td>
                        <td data-label="Thời điểm lập">{dateTime(order.created_at)}</td>
                        <td className="open-cell">
                          <Link href={orderUrl(order.order_code)} className="text-link">
                            {activeQueue === 'ready-drafts' && sales ? 'Mở để xác nhận' : 'Mở đơn'}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {totalPages > 1 && (
                  <div className="pagination-bar">
                    <span>Trang {qty(queueData.page)} / {qty(totalPages)} ({qty(queueData.total)} đơn)</span>
                    <div className="inline-actions">
                      {queueData.page > 1 && (
                        <Link
                          href={`/don-ban?queue=${encodeURIComponent(activeQueue)}&page=${queueData.page - 1}`}
                          className="btn btn-secondary"
                        >
                          <ArrowLeft size={14} aria-hidden="true" /> Trang trước
                        </Link>
                      )}
                      {queueData.page < totalPages && (
                        <Link
                          href={`/don-ban?queue=${encodeURIComponent(activeQueue)}&page=${queueData.page + 1}`}
                          className="btn btn-secondary"
                        >
                          Trang sau <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </Panel>
        </div>
      </>
    );
  }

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
          <Link href={role === 'SALES' ? '/catalogue' : '/'} className="text-link">{warehouse ? 'Xem tồn vật lý' : role === 'SALES' ? 'Mở catalogue' : 'Đối chiếu tồn kho'}</Link>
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

  return (
    <>
      <PageHead
        title={warehouse ? 'Hàng chờ soạn' : 'Đơn bán'}
        description={warehouse ? 'Theo dõi đơn đã xác nhận và đơn đang soạn.' : 'Theo dõi đơn bán sỉ và đơn sàn trong cùng danh sách.'}
        action={
          sales ? (
            orders.length > 0 ? (
              <div className="inline-actions">
                <Link href="/catalogue" className="btn btn-secondary">Mở catalogue</Link>
                <Link href="/don-ban/tao" className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đơn bán</Link>
              </div>
            ) : (
              <Link href="/don-ban/tao" className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đơn bán</Link>
            )
          ) : undefined
        }
      />
      <div className="detail-stack">
        <SectionTabsContainer tabs={tabs} sections={sections} ariaLabel="Chuyển nhóm màn hình đơn bán" />
      </div>
    </>
  );
}
