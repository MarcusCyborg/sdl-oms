import Link from 'next/link';
import { ArrowRight, Download, Plus } from 'lucide-react';
import { SectionTabsContainer, type TabItem } from '@/components/section-tabs';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import {
  listDamageRecords,
  listPendingExceptionApprovals,
  listReservationBlockedOrders,
  listSalesReturns,
} from '@/lib/data';
import {
  damageCreateUrl,
  damageLabels,
  damageUrl,
  dateTime,
  orderLabels,
  orderUrl,
  poCreateReservationShortageUrl,
  qty,
  returnListUrl,
  returnUrl,
  shipmentUrl,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function DamageAndReturnsHubPage({
  searchParams,
}: {
  searchParams: Promise<{ queue?: string | string[] }>;
}) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const rawQueue = typeof params.queue === 'string' ? params.queue.trim() : '';
  const activeQueue = rawQueue === 'pending-exceptions' || rawQueue === 'blocked' ? rawQueue : null;

  const [damageRecords, salesReturns, blockedOrders, pending] = await Promise.all([
    activeQueue ? Promise.resolve([]) : listDamageRecords(),
    activeQueue ? Promise.resolve([]) : listSalesReturns(),
    activeQueue === 'pending-exceptions' ? Promise.resolve([]) : listReservationBlockedOrders(),
    role === 'MANAGER' && activeQueue !== 'blocked' ? listPendingExceptionApprovals() : Promise.resolve(null),
  ]);

  const warehouse = role === 'WAREHOUSE';
  const manager = role === 'MANAGER';
  const pendingDamage = pending?.pendingDamageRecords ?? [];
  const pendingReturns = pending?.pendingReturnWriteOffs ?? [];
  const pendingCount = pendingDamage.length + pendingReturns.length;

  const pendingNode = manager && (pendingCount > 0 || activeQueue === 'pending-exceptions') ? (
    <Panel
      title="Hàng đợi duyệt hủy hàng hỏng"
      intro="Hồ sơ hỏng trong kho đang cách ly và phiếu trả có hàng hoàn hỏng chờ Quản lý tất toán."
    >
      {pendingCount === 0 ? (
        <Empty
          title="Không có hồ sơ chờ duyệt hủy"
          text="Hồ sơ cách ly tại kho (Q) và phiếu hoàn hỏng (D) chờ duyệt sẽ hiển thị tại đây."
        >
          <Link href="/hang-hong" className="text-link">Xem toàn bộ hàng hỏng &amp; trả</Link>
        </Empty>
      ) : (
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Chứng từ</th>
              <th scope="col">Loại xử lý</th>
              <th scope="col">Đối tượng / SKU</th>
              <th scope="col">Số lượng hỏng</th>
              <th scope="col">Ngày lập</th>
              <th scope="col"><span className="sr-only">Xem &amp; duyệt</span></th>
            </tr>
          </thead>
          <tbody>
            {pendingDamage.map(d => (
              <tr key={d.id}>
                <th scope="row"><Link href={damageUrl(d.damage_code)} className="text-link code">{d.damage_code}</Link></th>
                <td data-label="Loại xử lý"><Status variant="warn">Cách ly kho chính (Q)</Status></td>
                <td data-label="Đối tượng / SKU"><span className="code">{d.sku}</span> · {d.reason}</td>
                <td data-label="Số lượng hỏng"><strong>{qty(d.qty_base)} {unitLabel(d.base_unit)}</strong></td>
                <td data-label="Ngày lập">{dateTime(d.created_at)}</td>
                <td className="open-cell"><Link href={damageUrl(d.damage_code)} className="text-link">Xem &amp; duyệt</Link></td>
              </tr>
            ))}
            {pendingReturns.map(r => (
              <tr key={r.id}>
                <th scope="row"><Link href={returnUrl(r.return_code)} className="text-link code">{r.return_code}</Link></th>
                <td data-label="Loại xử lý"><Status variant="warn">Khu hoàn hỏng (D)</Status></td>
                <td data-label="Đối tượng / SKU">Đơn <span className="code">{r.order_code}</span> · {r.customer_name}</td>
                <td data-label="Số lượng hỏng"><strong>{qty(r.total_damaged)} đv cơ sở</strong></td>
                <td data-label="Ngày lập">{dateTime(r.created_at)}</td>
                <td className="open-cell"><Link href={returnUrl(r.return_code)} className="text-link">Xem &amp; duyệt</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  ) : null;

  const blockedNode = blockedOrders.length > 0 || activeQueue === 'blocked' ? (
    <Panel
      title="Đơn bán đang thiếu giữ — bị chặn bàn giao"
      intro="Các dòng đã xác nhận/đang soạn bị nhả giữ do cách ly hàng hỏng. Kho cần nhập bổ sung (nếu cần) rồi bấm giữ bù trên chi tiết đơn."
    >
      {blockedOrders.length === 0 ? (
        <Empty title="Không có đơn thiếu giữ" text="Các đơn bị thiếu giữ sau cách ly hàng hỏng sẽ hiển thị tại đây.">
          <Link href="/hang-hong" className="text-link">Xem toàn bộ hàng hỏng &amp; trả</Link>
        </Empty>
      ) : (
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Đơn bán</th>
              <th scope="col">SKU / Mã dòng</th>
              <th scope="col">Đã giữ / Cần</th>
              <th scope="col">Còn thiếu</th>
              <th scope="col">Khả dụng (V)</th>
              <th scope="col">Hồ sơ gây nhả</th>
              <th scope="col"><span className="sr-only">Mở đơn</span></th>
            </tr>
          </thead>
          <tbody>
            {blockedOrders.map(row => {
              const unit = unitLabel(row.base_unit);
              return (
                <tr key={row.sales_order_item_id}>
                  <th scope="row">
                    <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                    <small className="cell-sub">{orderLabels[row.order_status] ?? row.order_status}</small>
                  </th>
                  <td data-label="SKU / Mã dòng">
                    <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                    <small className="cell-sub code">{row.sales_order_item_id}</small>
                  </td>
                  <td data-label="Đã giữ / Cần">{qty(row.reserved_qty)} / {qty(row.base_qty)} {unit}</td>
                  <td data-label="Còn thiếu"><Status variant="warn">Thiếu {qty(row.shortage_qty)} {unit}</Status></td>
                  <td data-label="Khả dụng (V)"><strong className={row.available_now > 0 ? 'positive' : ''}>{qty(row.available_now)} {unit}</strong></td>
                  <td data-label="Hồ sơ gây nhả">
                    {row.damage_codes.length > 0 ? (
                      <div className="inline-actions">
                        {row.damage_codes.map(dc => (
                          <Link key={dc} href={damageUrl(dc)} className="text-link code">{dc}</Link>
                        ))}
                      </div>
                    ) : '—'}
                  </td>
                  <td className="open-cell">
                    <div className="inline-actions">
                      {warehouse && row.available_now < row.shortage_qty && (
                        <Link href={poCreateReservationShortageUrl({ orderCode: row.order_code, sku: row.sku, lineId: row.sales_order_item_id })} className="text-link">Mua bù</Link>
                      )}
                      <Link href={orderUrl(row.order_code)} className="text-link">Mở đơn</Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  ) : null;

  if (activeQueue === 'pending-exceptions') {
    return (
      <>
        <PageHead
          title="Hồ sơ hỏng chờ duyệt hủy"
          description="Tách riêng hồ sơ cách ly tại kho (Q) và phiếu hoàn hỏng khu hoàn (D)."
          back={{ href: '/', label: 'Tổng quan công việc' }}
          action={<Link href="/hang-hong" className="btn btn-secondary">Xem toàn bộ hàng hỏng &amp; trả</Link>}
        />
        <div className="detail-stack">{pendingNode ?? <Empty title="Không có quyền hoặc không có hồ sơ chờ" text="Chỉ Quản lý xem hàng đợi duyệt hủy." />}</div>
      </>
    );
  }

  if (activeQueue === 'blocked') {
    return (
      <>
        <PageHead
          title="Đơn thiếu giữ — chặn bàn giao"
          description="Danh sách các dòng đơn bị nhả giữ do cách ly hàng hỏng."
          back={{ href: '/', label: 'Tổng quan công việc' }}
          action={<Link href="/hang-hong" className="btn btn-secondary">Xem toàn bộ hàng hỏng &amp; trả</Link>}
        />
        <div className="detail-stack">{blockedNode}</div>
      </>
    );
  }

  const damageNode = (
    <Panel
      title="Hồ sơ hàng hỏng trong kho (X3)"
      intro="Ghi nhận cách ly từ tồn kho chính; giữ nguyên H và chỉ giảm H/Q khi Quản lý duyệt hủy."
    >
      {damageRecords.length === 0 ? (
        <Empty
          title="Chưa có hồ sơ hàng hỏng"
          text="Khi Kho phát hiện hàng hỏng và cách ly trong kho, hồ sơ sẽ hiển thị tại đây."
        >
          {warehouse && <Link href={damageCreateUrl} className="text-link">Báo hỏng &amp; cách ly ngay</Link>}
        </Empty>
      ) : (
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Mã hồ sơ</th>
              <th scope="col">SKU</th>
              <th scope="col">Số lượng</th>
              <th scope="col">Lý do</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Đơn ảnh hưởng</th>
              <th scope="col">Người lập / Duyệt</th>
              <th scope="col"><span className="sr-only">Chi tiết</span></th>
            </tr>
          </thead>
          <tbody>
            {damageRecords.map(d => (
              <tr key={d.id}>
                <th scope="row"><Link href={damageUrl(d.damage_code)} className="text-link code">{d.damage_code}</Link></th>
                <td data-label="SKU"><Link href={skuUrl(d.sku)} className="text-link code">{d.sku}</Link><small className="cell-sub">{d.product_name}</small></td>
                <td data-label="Số lượng"><strong>{qty(d.qty_base)} {unitLabel(d.base_unit)}</strong></td>
                <td data-label="Lý do">{d.reason}</td>
                <td data-label="Trạng thái"><Status variant={d.status === 'QUARANTINED' ? 'warn' : 'ok'}>{damageLabels[d.status] ?? d.status}</Status></td>
                <td data-label="Đơn ảnh hưởng">{d.affected_orders > 0 ? `${qty(d.affected_orders)} đơn` : 'Không ảnh hưởng giữ'}</td>
                <td data-label="Người lập / Duyệt">{d.reported_by_name}{d.approved_by_name ? ` → ${d.approved_by_name}` : ''}</td>
                <td className="open-cell"><Link href={damageUrl(d.damage_code)} className="row-link" aria-label={`Xem hồ sơ ${d.damage_code}`}><span className="mobile-only">Chi tiết</span><ArrowRight size={17} aria-hidden="true" /></Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );

  const returnsNode = (
    <Panel
      title="Phiếu trả hàng sau xuất (R1 / R2)"
      intro="Ghi nhận trả hàng từ phiếu xuất đã bàn giao; phân tách hàng tốt nhập lại và hàng hoàn hỏng chờ Quản lý tất toán."
      action={<Link href={returnListUrl} className="text-link view-all">Danh sách phiếu trả <ArrowRight size={15} aria-hidden="true" /></Link>}
    >
      {salesReturns.length === 0 ? (
        <Empty
          kind="orders"
          title="Chưa có phiếu trả hàng"
          text="Kho mở chi tiết phiếu xuất của đơn Đã xuất / Hoàn tất để lập phiếu trả."
        >
          <Link href="/don-ban" className="text-link">Mở danh sách đơn &amp; phiếu xuất</Link>
        </Empty>
      ) : (
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Mã phiếu trả</th>
              <th scope="col">Phiếu xuất / Đơn bán</th>
              <th scope="col">Tốt nhập lại</th>
              <th scope="col">Hoàn hỏng</th>
              <th scope="col">Xử lý khu hoàn</th>
              <th scope="col"><span className="sr-only">Chi tiết</span></th>
            </tr>
          </thead>
          <tbody>
            {salesReturns.map(r => (
              <tr key={r.id}>
                <th scope="row"><Link href={returnUrl(r.return_code)} className="text-link code">{r.return_code}</Link></th>
                <td data-label="Phiếu xuất / Đơn bán">
                  <Link href={shipmentUrl(r.shipment_code)} className="text-link code">{r.shipment_code}</Link>
                  {' · '}
                  <Link href={orderUrl(r.order_code)} className="text-link code">{r.order_code}</Link>
                </td>
                <td data-label="Tốt nhập lại"><strong className="positive">{qty(r.total_sellable)}</strong></td>
                <td data-label="Hoàn hỏng"><strong>{qty(r.total_damaged)}</strong></td>
                <td data-label="Xử lý khu hoàn">
                  {r.total_damaged === 0 ? (
                    <Status variant="neutral">Không có hỏng</Status>
                  ) : r.damaged_written_off_at ? (
                    <Status variant="ok">Đã duyệt hủy ({r.damaged_written_off_by_name})</Status>
                  ) : (
                    <Status variant="warn">Chờ Quản lý hủy</Status>
                  )}
                </td>
                <td className="open-cell"><Link href={returnUrl(r.return_code)} className="row-link" aria-label={`Xem phiếu trả ${r.return_code}`}><span className="mobile-only">Chi tiết</span><ArrowRight size={17} aria-hidden="true" /></Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );

  const sections = [
    ...(pendingNode ? [{ id: 'pending', node: pendingNode }] : []),
    ...(blockedNode ? [{ id: 'blocked', node: blockedNode }] : []),
    { id: 'damage', node: damageNode },
    { id: 'returns', node: returnsNode },
  ];

  const tabs: TabItem[] = [
    { id: 'all', label: 'Tất cả nhóm' },
    ...(pendingNode ? [{ id: 'pending', label: 'Chờ duyệt hủy', count: pendingCount, tone: 'warn' as const }] : []),
    ...(blockedNode ? [{ id: 'blocked', label: 'Đơn thiếu giữ', count: blockedOrders.length, tone: 'warn' as const }] : []),
    { id: 'damage', label: 'Hàng hỏng kho (X3)', count: damageRecords.length },
    { id: 'returns', label: 'Phiếu trả (R1/R2)', count: salesReturns.length },
  ];

  return (
    <>
      <PageHead
        title="Hàng hỏng & trả hàng"
        description="Kho ghi nhận cách ly hàng hỏng, giữ bù đơn thiếu và nhận hàng trả; Quản lý duyệt hủy hàng hỏng trong kho và tại khu hoàn."
        action={
          warehouse || manager ? (
            <div className="inline-actions">
              <a href="/ton-kho/xuat" download className="btn btn-secondary">
                <Download size={16} aria-hidden="true" />
                Xuất sổ kho (.xlsx)
              </a>
              {warehouse && (
                <Link href={damageCreateUrl} className="btn btn-primary">
                  <Plus size={16} aria-hidden="true" />
                  Báo hỏng &amp; cách ly
                </Link>
              )}
            </div>
          ) : undefined
        }
      />

      <div className="detail-stack">
        <SectionTabsContainer tabs={tabs} sections={sections} ariaLabel="Chuyển nhóm màn hình hàng hỏng và trả hàng" />
      </div>
    </>
  );
}
