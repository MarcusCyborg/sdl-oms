import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { PurchasesTablePanel } from '@/components/purchases-table-panel';
import { SectionTabsContainer, type TabItem } from '@/components/section-tabs';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { listPendingPurchaseApprovals, listPurchaseOrders, listReorderAlerts, listShortageDrafts } from '@/lib/data';
import {
  dateTime,
  orderUrl,
  poCreateUrl,
  poStatusLabel,
  poStatusVariant,
  poUrl,
  qty,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { listPurchaseOrderQueuePageServer } from '@/lib/reporting/server';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function PurchaseOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ queue?: string | string[]; page?: string | string[] }>;
}) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const warehouse = role === 'WAREHOUSE';
  const manager = role === 'MANAGER';
  const rawQueue = typeof params.queue === 'string' ? params.queue.trim() : '';
  const activeQueue = rawQueue === 'pending-approval' || rawQueue === 'receiving' ? rawQueue : null;
  const parsedPage = typeof params.page === 'string' ? Number.parseInt(params.page, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  if (activeQueue) {
    const queueData = await listPurchaseOrderQueuePageServer({ queue: activeQueue, page, pageSize: 20 });
    const totalPages = Math.max(1, Math.ceil(queueData.total / queueData.pageSize));
    const isPending = activeQueue === 'pending-approval';

    return (
      <>
        <PageHead
          title={isPending ? 'PO chờ Quản lý duyệt' : 'PO chờ nhận hàng'}
          description={
            isPending
              ? 'Các đề nghị mua hàng đang chờ Admin/Manager phê duyệt hoặc trả sửa.'
              : 'Các đơn mua đã gửi NCC và còn số lượng chưa nhập kho đủ.'
          }
          back={{ href: '/', label: 'Tổng quan công việc' }}
          action={
            <div className="inline-actions">
              <Link href="/don-mua" className="btn btn-secondary">Xem toàn bộ PO</Link>
              {warehouse && (
                <Link href={poCreateUrl} className="btn btn-primary">
                  <Plus size={16} aria-hidden="true" />
                  Tạo đề nghị mua
                </Link>
              )}
            </div>
          }
        />
        <div className="detail-stack">
          <Panel title={`Kết quả đã lọc (${qty(queueData.total)} PO)`}>
            {queueData.rows.length === 0 ? (
              <Empty
                title={isPending ? 'Không có PO chờ duyệt' : 'Không có PO chờ nhận'}
                text="Các đơn mua phù hợp bộ lọc sẽ hiển thị tại đây."
              >
                <Link href="/don-mua" className="text-link">Mở danh sách PO đầy đủ</Link>
              </Empty>
            ) : (
              <>
                <table className="data-table stack-table">
                  <thead>
                    <tr>
                      <th scope="col">Mã PO</th>
                      <th scope="col">Nhà cung cấp</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Lý do mua</th>
                      <th scope="col">{isPending ? 'Tổng đặt' : 'Đã nhận / Đặt'}</th>
                      <th scope="col">{isPending ? 'Ngày lập' : 'Còn chờ nhận'}</th>
                      <th scope="col"><span className="sr-only">Mở</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {queueData.rows.map(po => (
                      <tr key={po.id}>
                        <th scope="row"><Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link></th>
                        <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                        <td data-label="Trạng thái">
                          <Status variant={poStatusVariant(po.status, po.approved_by, po.sent_at)}>
                            {poStatusLabel(po.status, po.approved_by, po.sent_at)}
                          </Status>
                        </td>
                        <td data-label="Lý do mua">{po.reason ?? <span className="secondary">—</span>}</td>
                        <td data-label={isPending ? 'Tổng đặt' : 'Đã nhận / Đặt'}>
                          {isPending ? `${qty(po.ordered_total)} (${po.line_count} dòng)` : `${qty(po.received_total)} / ${qty(po.ordered_total)}`}
                        </td>
                        <td data-label={isPending ? 'Ngày lập' : 'Còn chờ nhận'}>
                          {isPending ? dateTime(po.created_at) : <strong>{qty(po.undelivered_total)}</strong>}
                        </td>
                        <td className="open-cell">
                          <Link href={poUrl(po.po_code)} className="text-link">
                            {isPending && manager ? 'Xem & duyệt' : 'Mở PO'}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {totalPages > 1 && (
                  <div className="pagination-bar">
                    <span>Trang {qty(queueData.page)} / {qty(totalPages)} ({qty(queueData.total)} PO)</span>
                    <div className="inline-actions">
                      {queueData.page > 1 && (
                        <Link href={`/don-mua?queue=${activeQueue}&page=${queueData.page - 1}`} className="btn btn-secondary">
                          <ArrowLeft size={14} aria-hidden="true" /> Trang trước
                        </Link>
                      )}
                      {queueData.page < totalPages && (
                        <Link href={`/don-mua?queue=${activeQueue}&page=${queueData.page + 1}`} className="btn btn-secondary">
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

  const [purchaseOrders, reorderAlerts, shortageDrafts, pendingApprovals] = await Promise.all([
    listPurchaseOrders(),
    warehouse ? listReorderAlerts() : Promise.resolve([]),
    warehouse ? listShortageDrafts() : Promise.resolve([]),
    manager ? listPendingPurchaseApprovals() : Promise.resolve([]),
  ]);

  const queueNode = manager && pendingApprovals.length > 0 ? (
    <Panel
      title="Hàng đợi duyệt đề nghị mua"
      intro="Quản lý duyệt hoặc trả sửa về Draft để Kho điều chỉnh."
    >
      <table className="data-table stack-table">
        <thead>
          <tr>
            <th scope="col">Mã PO</th>
            <th scope="col">Nhà cung cấp</th>
            <th scope="col">Lý do mua</th>
            <th scope="col">Tổng đặt cơ sở</th>
            <th scope="col">Ngày lập</th>
            <th scope="col"><span className="sr-only">Mở</span></th>
          </tr>
        </thead>
        <tbody>
          {pendingApprovals.map(po => (
            <tr key={po.id}>
              <th scope="row">
                <Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link>
              </th>
              <td data-label="Nhà cung cấp">{po.supplier_name}</td>
              <td data-label="Lý do mua">{po.reason ?? <span className="secondary">Đề nghị nhập bổ sung</span>}</td>
              <td data-label="Tổng đặt cơ sở"><strong>{qty(po.ordered_total)}</strong> ({po.line_count} dòng)</td>
              <td data-label="Ngày lập">{dateTime(po.created_at)}</td>
              <td className="open-cell">
                <Link href={poUrl(po.po_code)} className="text-link">Xem &amp; duyệt</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  ) : null;

  const suggestionsNode = warehouse && (reorderAlerts.length > 0 || shortageDrafts.length > 0) ? (
    <Panel
      title="Gợi ý cần đề nghị mua bổ sung"
      intro="Chọn SKU dưới ngưỡng (H − Q < ngưỡng) hoặc đơn nháp đang thiếu để lập PO."
    >
      <table className="data-table stack-table">
        <thead>
          <tr>
            <th scope="col">SKU</th>
            <th scope="col">Lý do mua</th>
            <th scope="col">H − Q / Khả dụng</th>
            <th scope="col">Đang về</th>
            <th scope="col"><span className="sr-only">Thao tác</span></th>
          </tr>
        </thead>
        <tbody>
          {reorderAlerts.map(item => {
            const unit = unitLabel(item.base_unit);
            const net = item.on_hand - item.quarantine;
            return (
              <tr key={`reorder-${item.sku}`}>
                <th scope="row">
                  <Link href={skuUrl(item.sku)} className="text-link code">{item.sku}</Link>
                  <small className="cell-sub">{item.name}</small>
                </th>
                <td data-label="Lý do mua">
                  <Status variant="warn">Dưới ngưỡng ({qty(item.reorder_point)} {unit})</Status>
                </td>
                <td data-label="H − Q / Khả dụng">
                  <strong>H − Q = {qty(net)} {unit}</strong>
                </td>
                <td data-label="Đang về">{qty(item.incoming)} {unit}</td>
                <td className="open-cell">
                  <Link href={`${poCreateUrl}?sku=${encodeURIComponent(item.sku)}&reason=reorder`} className="text-link">
                    Đề nghị mua bù
                  </Link>
                </td>
              </tr>
            );
          })}
          {shortageDrafts.map(row => {
            const unit = unitLabel(row.base_unit);
            return (
              <tr key={`draft-${row.order_code}-${row.sku}`}>
                <th scope="row">
                  <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                  <small className="cell-sub">{row.product_name}</small>
                </th>
                <td data-label="Lý do mua">
                  Đơn <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                  {row.external_order_ref ? ` (${row.external_order_ref})` : ''} thiếu <strong>{qty(row.shortage)} {unit}</strong>
                </td>
                <td data-label="H − Q / Khả dụng">
                  H − Q = {qty(row.on_hand - row.quarantine)} · Khả dụng {qty(row.available)} {unit}
                </td>
                <td data-label="Đang về">{qty(row.incoming)} {unit}</td>
                <td className="open-cell">
                  <Link
                    href={`${poCreateUrl}?sku=${encodeURIComponent(row.sku)}&order=${encodeURIComponent(row.order_code)}&reason=shortage`}
                    className="text-link"
                  >
                    Đề nghị mua bù
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  ) : null;

  const listNode = (
    <PurchasesTablePanel
      title="Danh sách đơn mua hàng"
      purchaseOrders={purchaseOrders}
      emptyState={
        <Empty
          title="Chưa có đơn mua hàng"
          text="Đơn mua bổ sung và đơn mua đầu kỳ sẽ xuất hiện tại đây."
        >
          {warehouse && (
            <Link href={poCreateUrl} className="text-link">
              Tạo đề nghị mua đầu tiên
            </Link>
          )}
        </Empty>
      }
    />
  );

  const sections = [
    ...(queueNode ? [{ id: 'queue', node: queueNode }] : []),
    ...(suggestionsNode ? [{ id: 'suggestions', node: suggestionsNode }] : []),
    { id: 'list', node: listNode },
  ];

  const tabs: TabItem[] = [
    { id: 'all', label: 'Tất cả nhóm' },
    ...(queueNode ? [{ id: 'queue', label: 'Chờ duyệt PO', count: pendingApprovals.length, tone: 'warn' as const }] : []),
    ...(suggestionsNode ? [{ id: 'suggestions', label: 'Gợi ý mua bù', count: reorderAlerts.length + shortageDrafts.length, tone: 'warn' as const }] : []),
    { id: 'list', label: 'Danh sách PO', count: purchaseOrders.length },
  ];

  return (
    <>
      <PageHead
        title="Đơn mua hàng (PO)"
        description={
          manager
            ? 'Duyệt hoặc trả sửa đề nghị mua từ Kho và theo dõi tiến độ nhập.'
            : warehouse
              ? 'Lập đề nghị mua từ SKU dưới ngưỡng hoặc đơn thiếu, gửi NCC và ghi nhận nhập nhiều đợt.'
              : 'Theo dõi đơn mua bổ sung và lượng hàng đang về theo từng SKU.'
        }
        action={
          warehouse ? (
            <Link href={poCreateUrl} className="btn btn-primary">
              <Plus size={16} aria-hidden="true" />
              Tạo đề nghị mua
            </Link>
          ) : undefined
        }
      />

      <div className="detail-stack">
        <SectionTabsContainer tabs={tabs} sections={sections} ariaLabel="Chuyển nhóm màn hình đơn mua" />
      </div>
    </>
  );
}
