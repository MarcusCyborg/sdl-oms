'use client';

import { ArrowRight, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { SegmentedTabs, type TabItem } from '@/components/section-tabs';
import { Empty, Panel, Status } from '@/components/ui';
import type { PurchaseOrderSummary } from '@/lib/data';
import { dateTime, poStatusLabel, poStatusVariant, poUrl, qty } from '@/lib/format';

export function PurchasesTablePanel({
  title,
  purchaseOrders,
  emptyState,
}: {
  title: string;
  purchaseOrders: PurchaseOrderSummary[];
  emptyState: ReactNode;
}) {
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');

  const tabs = useMemo<TabItem[]>(() => {
    const counts = {
      DRAFT: 0,
      PENDING: 0,
      ACTIVE: 0,
      DONE: 0,
    };
    for (const po of purchaseOrders) {
      if (po.status === 'DRAFT') counts.DRAFT += 1;
      else if (po.status === 'PENDING_APPROVAL') counts.PENDING += 1;
      else if (po.status === 'OPEN' || po.status === 'PARTIALLY_RECEIVED') counts.ACTIVE += 1;
      else if (po.status === 'CLOSED' || po.status === 'CANCELLED') counts.DONE += 1;
    }

    const list: TabItem[] = [{ id: 'all', label: 'Tất cả', count: purchaseOrders.length }];
    if (counts.DRAFT > 0) list.push({ id: 'DRAFT', label: 'Đơn nháp', count: counts.DRAFT });
    if (counts.PENDING > 0) list.push({ id: 'PENDING', label: 'Chờ duyệt / Gửi', count: counts.PENDING, tone: 'warn' });
    if (counts.ACTIVE > 0) list.push({ id: 'ACTIVE', label: 'Đang nhận hàng', count: counts.ACTIVE, tone: 'ok' });
    if (counts.DONE > 0) list.push({ id: 'DONE', label: 'Kết thúc PO', count: counts.DONE });
    return list;
  }, [purchaseOrders]);

  const activeTab = tabs.some(t => t.id === tab) ? tab : 'all';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return purchaseOrders.filter(po => {
      if (activeTab === 'DRAFT' && po.status !== 'DRAFT') return false;
      if (activeTab === 'PENDING' && po.status !== 'PENDING_APPROVAL') return false;
      if (activeTab === 'ACTIVE' && po.status !== 'OPEN' && po.status !== 'PARTIALLY_RECEIVED') return false;
      if (activeTab === 'DONE' && po.status !== 'CLOSED' && po.status !== 'CANCELLED') return false;

      if (!q) return true;
      return (
        po.po_code.toLowerCase().includes(q) ||
        po.supplier_name.toLowerCase().includes(q) ||
        (po.reason?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [purchaseOrders, activeTab, query]);

  return (
    <Panel title={title}>
      {purchaseOrders.length === 0 ? (
        emptyState
      ) : (
        <>
          <div className="filter-toolbar">
            {tabs.length > 2 ? (
              <SegmentedTabs tabs={tabs} activeId={activeTab} onChange={setTab} ariaLabel="Lọc đơn mua theo trạng thái" />
            ) : (
              <span className="secondary" style={{ fontSize: 12 }}>
                {purchaseOrders.length} đơn mua
              </span>
            )}
            <div className="filter-search">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.currentTarget.value)}
                placeholder="Lọc mã PO, NCC, lý do..."
                aria-label="Lọc nhanh danh sách đơn mua"
              />
              {query && (
                <button
                  type="button"
                  className="filter-clear"
                  aria-label="Xóa từ khóa lọc PO"
                  onClick={() => setQuery('')}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {filtered.length === 0 ? (
            <Empty
              kind="search"
              title="Không có đơn mua phù hợp bộ lọc"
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
                Hiện tất cả PO
              </button>
            </Empty>
          ) : (
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Mã PO</th>
                  <th scope="col">Nhà cung cấp</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Đã đặt / Đã nhận</th>
                  <th scope="col">Đang về</th>
                  <th scope="col">Phiếu nhập</th>
                  <th scope="col">Ngày tạo</th>
                  <th scope="col"><span className="sr-only">Chi tiết</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(po => (
                  <tr key={po.id}>
                    <th scope="row">
                      <Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link>
                      {po.reason && <small className="cell-sub">{po.reason}</small>}
                    </th>
                    <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                    <td data-label="Trạng thái">
                      <Status variant={poStatusVariant(po.status, po.approved_by, po.sent_at)}>
                        {poStatusLabel(po.status, po.approved_by, po.sent_at)}
                      </Status>
                    </td>
                    <td data-label="Đã đặt / Đã nhận">
                      <strong>{qty(po.received_total)}</strong> / {qty(po.ordered_total)}
                    </td>
                    <td data-label="Đang về">{qty(po.incoming_total)}</td>
                    <td data-label="Phiếu nhập">{qty(po.receipt_count)} phiếu</td>
                    <td data-label="Ngày tạo">{dateTime(po.created_at)}</td>
                    <td className="open-cell">
                      <Link href={poUrl(po.po_code)} className="row-link" aria-label={`Xem đơn mua ${po.po_code}`}>
                        <span className="mobile-only">Chi tiết</span>
                        <ArrowRight size={17} aria-hidden="true" />
                      </Link>
                    </td>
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
