'use client';

import { ArrowRight, Download, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { SegmentedTabs, type TabItem } from '@/components/section-tabs';
import { Empty, Panel, Status } from '@/components/ui';
import type { OrderSummary } from '@/lib/data';
import { channelLabel, currency, dateTime, invoiceUrl, orderLabels, orderUrl, returnUrl, shipmentUrl } from '@/lib/format';

function statusVariant(status: string): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'CONFIRMED' || status === 'SHIPPED' || status === 'COMPLETED') return 'ok';
  if (status === 'PACKING' || status === 'RETURNED') return 'warn';
  if (status === 'CANCELLED') return 'danger';
  return 'neutral';
}

export function OrdersTablePanel({
  title,
  orders,
  emptyState,
}: {
  title: string;
  orders: OrderSummary[];
  emptyState: ReactNode;
}) {
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');

  const tabs = useMemo<TabItem[]>(() => {
    const counts = {
      DRAFT: 0,
      CONFIRMED: 0,
      PACKING: 0,
      DONE: 0,
      EXCEPTION: 0,
      SHORTAGE: 0,
    };
    for (const o of orders) {
      if (o.status === 'DRAFT') counts.DRAFT += 1;
      else if (o.status === 'CONFIRMED') counts.CONFIRMED += 1;
      else if (o.status === 'PACKING') counts.PACKING += 1;
      else if (o.status === 'SHIPPED' || o.status === 'COMPLETED') counts.DONE += 1;
      else if (o.status === 'CANCELLED' || o.status === 'RETURNED') counts.EXCEPTION += 1;

      if ((o.status === 'CONFIRMED' || o.status === 'PACKING') && o.has_reservation_shortage) {
        counts.SHORTAGE += 1;
      }
    }

    const list: TabItem[] = [{ id: 'all', label: 'Tất cả', count: orders.length }];
    if (counts.SHORTAGE > 0) list.push({ id: 'SHORTAGE', label: 'Thiếu giữ', count: counts.SHORTAGE, tone: 'warn' });
    if (counts.DRAFT > 0) list.push({ id: 'DRAFT', label: 'Đơn nháp', count: counts.DRAFT });
    if (counts.CONFIRMED > 0) list.push({ id: 'CONFIRMED', label: 'Chờ soạn', count: counts.CONFIRMED, tone: 'ok' });
    if (counts.PACKING > 0) list.push({ id: 'PACKING', label: 'Đang soạn', count: counts.PACKING, tone: 'warn' });
    if (counts.DONE > 0) list.push({ id: 'DONE', label: 'Đã xuất / Giao', count: counts.DONE });
    if (counts.EXCEPTION > 0) list.push({ id: 'EXCEPTION', label: 'Hủy / Trả', count: counts.EXCEPTION });
    return list;
  }, [orders]);

  const activeTab = tabs.some(t => t.id === tab) ? tab : 'all';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter(order => {
      if (activeTab === 'SHORTAGE') {
        if (!((order.status === 'CONFIRMED' || order.status === 'PACKING') && order.has_reservation_shortage)) return false;
      } else if (activeTab === 'DONE') {
        if (order.status !== 'SHIPPED' && order.status !== 'COMPLETED') return false;
      } else if (activeTab === 'EXCEPTION') {
        if (order.status !== 'CANCELLED' && order.status !== 'RETURNED') return false;
      } else if (activeTab !== 'all' && order.status !== activeTab) {
        return false;
      }

      if (!q) return true;
      return (
        order.order_code.toLowerCase().includes(q) ||
        order.customer.toLowerCase().includes(q) ||
        (order.external_order_ref?.toLowerCase().includes(q) ?? false) ||
        (order.invoice_code?.toLowerCase().includes(q) ?? false) ||
        (order.shipment_code?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [orders, activeTab, query]);

  const exportHref = useMemo(() => {
    const sp = new URLSearchParams();
    if (activeTab !== 'all') sp.set('tab', activeTab);
    if (query.trim()) sp.set('q', query.trim());
    const qs = sp.toString();
    return qs ? `/don-ban/xuat?${qs}` : '/don-ban/xuat';
  }, [activeTab, query]);

  return (
    <Panel title={title}>
      {orders.length === 0 ? (
        emptyState
      ) : (
        <>
          <div className="filter-toolbar">
            {tabs.length > 2 ? (
              <SegmentedTabs tabs={tabs} activeId={activeTab} onChange={setTab} ariaLabel="Lọc đơn bán theo trạng thái" />
            ) : (
              <span className="secondary" style={{ fontSize: 12 }}>
                {orders.length} đơn hàng
              </span>
            )}
            <div className="panel-head-actions">
              <div className="filter-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={e => setQuery(e.currentTarget.value)}
                  placeholder="Lọc mã đơn, khách hàng..."
                  aria-label="Lọc nhanh danh sách đơn bán"
                />
                {query && (
                  <button
                    type="button"
                    className="filter-clear"
                    aria-label="Xóa từ khóa lọc đơn"
                    onClick={() => setQuery('')}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              <a href={exportHref} download className="btn btn-secondary">
                <Download size={16} aria-hidden="true" />
                Xuất Excel (.xlsx)
              </a>
            </div>
          </div>

          {filtered.length === 0 ? (
            <Empty
              kind="search"
              title="Không có đơn phù hợp bộ lọc"
              text="Thử xóa từ khóa hoặc chuyển về tab Tất cả để xem toàn bộ danh sách."
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setTab('all');
                  setQuery('');
                }}
              >
                Hiện tất cả đơn
              </button>
            </Empty>
          ) : (
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã đơn</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Kênh</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Tổng tiền</th>
                  <th scope="col">Chứng từ</th>
                  <th scope="col">Ngày tạo</th>
                  <th scope="col"><span className="sr-only">Chi tiết</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(order => (
                  <tr key={order.order_code}>
                    <th scope="row">
                      <Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link>
                      {order.external_order_ref && <small className="cell-sub code">Sàn: {order.external_order_ref}</small>}
                    </th>
                    <td data-label="Khách hàng">{order.customer}</td>
                    <td data-label="Kênh">{channelLabel(order.channel)}</td>
                    <td data-label="Trạng thái">
                      <Status variant={statusVariant(order.status)}>{orderLabels[order.status] ?? order.status}</Status>
                      {order.status === 'DRAFT' && (
                        <small className={order.has_shortage ? 'cell-sub warning-text' : 'cell-sub positive'}>
                          {order.has_shortage ? 'Thiếu tồn khả dụng' : 'Đủ tồn · sẵn sàng xác nhận'}
                        </small>
                      )}
                      {(order.status === 'CONFIRMED' || order.status === 'PACKING') && order.has_reservation_shortage && (
                        <small className="cell-sub warning-text">Thiếu giữ — chặn bàn giao</small>
                      )}
                    </td>
                    <td data-label="Tổng tiền"><strong>{currency(order.total_amount)}</strong></td>
                    <td data-label="Chứng từ">
                      <div className="inline-actions">
                        {order.invoice_code ? <Link href={invoiceUrl(order.invoice_code)} className="text-link code">{order.invoice_code}</Link> : <span className="secondary">—</span>}
                        {order.shipment_code && <Link href={shipmentUrl(order.shipment_code)} className="text-link code">{order.shipment_code}</Link>}
                        {order.return_code && <Link href={returnUrl(order.return_code)} className="text-link code">{order.return_code}</Link>}
                      </div>
                    </td>
                    <td data-label="Ngày tạo">{dateTime(order.created_at)}</td>
                    <td className="open-cell"><Link href={orderUrl(order.order_code)} className="row-link" aria-label={`Xem đơn ${order.order_code}`}><span className="mobile-only">Chi tiết</span><ArrowRight size={17} aria-hidden="true" /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </Panel>
  );
}
