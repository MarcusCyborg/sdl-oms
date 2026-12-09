import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { WriteOffDamageButton } from '@/components/returns-damage-actions';
import { Empty, PageHead, Panel, Status } from '@/components/ui';
import { getDamageRecord } from '@/lib/data';
import {
  bucketLabels,
  damageLabels,
  damageListUrl,
  dateTime,
  movementLabels,
  orderLabels,
  orderUrl,
  qty,
  signed,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

const noticeMap: Record<string, { variant: 'ok' | 'warn'; title: string; text: string }> = {
  created: { variant: 'ok', title: 'Đã ghi nhận cách ly hàng hỏng', text: 'Đã tăng tồn cách ly (Q), giữ nguyên H và điều chỉnh giữ đơn bán nếu cần.' },
  'already-recorded': { variant: 'warn', title: 'Hồ sơ hỏng đã được ghi nhận trước đó', text: 'Hệ thống giữ nguyên hồ sơ hiện có và không cách ly lần hai.' },
  'written-off': { variant: 'ok', title: 'Đã duyệt hủy hàng hỏng trong kho', text: 'Đã ghi giảm đồng thời Tồn vật lý (H) và Cách ly (Q); khả dụng (V) và hoàn hỏng (D) không đổi.' },
  'already-written-off': { variant: 'warn', title: 'Hồ sơ đã được duyệt hủy trước đó', text: 'Không sinh biến động hủy hàng lần hai.' },
};

export default async function DamageDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const [{ code }, query, role] = await Promise.all([params, searchParams, getRole()]);
  const record = await getDamageRecord(code);
  if (!record) notFound();

  const unit = unitLabel(record.base_unit);
  const noticeKey = typeof query.notice === 'string' ? query.notice : undefined;
  const notice = noticeKey ? noticeMap[noticeKey] : undefined;
  const hasBlockedLines = record.affectedLines.some(l => (l.shortage_now ?? 0) > 0);

  return (
    <>
      <PageHead
        title={record.damage_code}
        description={`Hồ sơ hàng hỏng trong kho · ${record.sku} (${record.product_name})`}
        tag={<Status variant={record.status === 'QUARANTINED' ? 'warn' : 'ok'}>{damageLabels[record.status] ?? record.status}</Status>}
        back={{ href: damageListUrl, label: 'Hàng hỏng & trả hàng' }}
      />

      <div className="detail-stack">
        {notice && (
          <div className={`banner ${notice.variant === 'ok' ? 'banner-ok' : 'banner-warn'}`} role="status">
            {notice.variant === 'ok' ? <CheckCircle2 size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
            <div>
              <strong>{notice.title}</strong>
              <span>{notice.text}</span>
            </div>
          </div>
        )}

        {hasBlockedLines && (
          <div className="banner banner-warn" role="alert">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Có đơn bán bị thiếu giữ và đang bị chặn bàn giao</strong>
              <span>Kho cần nhập bổ sung hàng tốt (qua PO) rồi bấm giữ bù trên từng đơn bị ảnh hưởng trước khi bàn giao.</span>
            </div>
          </div>
        )}

        <Panel title="Thông tin hồ sơ hàng hỏng">
          <dl className="document-fields">
            <div><dt>Sản phẩm / SKU</dt><dd><Link href={skuUrl(record.sku)} className="text-link code">{record.sku}</Link> · {record.product_name}</dd></div>
            <div><dt>Số lượng hỏng cách ly</dt><dd><strong>{qty(record.qty_base)} {unit}</strong></dd></div>
            <div><dt>Lý do hỏng</dt><dd>{record.reason}</dd></div>
            <div><dt>Trạng thái xử lý</dt><dd>{damageLabels[record.status] ?? record.status}</dd></div>
            <div><dt>Người báo / Thời điểm</dt><dd>{record.reported_by_name} · {dateTime(record.created_at)}</dd></div>
            <div>
              <dt>Quản lý duyệt hủy</dt>
              <dd>
                {record.approved_by_name && record.resolved_at
                  ? `${record.approved_by_name} · ${dateTime(record.resolved_at)}`
                  : <span className="secondary">Đang chờ Quản lý duyệt (vẫn đang cách ly)</span>}
              </dd>
            </div>
            {record.resolution_note && (
              <div><dt>Ghi chú duyệt hủy</dt><dd>{record.resolution_note}</dd></div>
            )}
          </dl>
        </Panel>

        <Panel title={`Số dư hiện tại của ${record.sku}`} intro="Kiểm tra nhanh bốn số dư và khả dụng V = H − Q − R sau thao tác.">
          <dl className="metric-band">
            <div><dt>Tồn vật lý (H)</dt><dd>{qty(record.on_hand)} {unit}</dd></div>
            <div><dt>Cách ly (Q)</dt><dd>{qty(record.quarantine)} {unit}</dd></div>
            <div><dt>Đã giữ (R) / Khả dụng (V)</dt><dd>{qty(record.reserved)} / <span className="positive">{qty(record.available)}</span> {unit}</dd></div>
          </dl>
        </Panel>

        <Panel title="Đơn bán bị nhả giữ & ảnh hưởng" intro="Các dòng đơn bán bị nhả giữ (RELEASE / R−) do đợt cách ly này.">
          {record.affectedLines.length === 0 ? (
            <Empty title="Không ảnh hưởng phần đã giữ" text="Lượng hàng tốt còn lại vẫn đủ đáp ứng các đơn đang giữ nên không cần nhả giữ." />
          ) : (
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">Đơn bán &amp; mã dòng</th>
                  <th scope="col">Trạng thái đơn</th>
                  <th scope="col">Nhu cầu dòng</th>
                  <th scope="col">Bị nhả bởi hồ sơ</th>
                  <th scope="col">Đang giữ hiện tại</th>
                  <th scope="col">Còn thiếu</th>
                  <th scope="col">Lý do chặn xuất</th>
                </tr>
              </thead>
              <tbody>
                {record.affectedLines.map(line => (
                  <tr key={line.sales_order_item_id}>
                    <th scope="row">
                      <Link href={orderUrl(line.order_code)} className="text-link code">{line.order_code}</Link>
                      <small className="cell-sub code">Dòng: {line.sales_order_item_id}</small>
                    </th>
                    <td data-label="Trạng thái đơn">{orderLabels[line.order_status] ?? line.order_status}</td>
                    <td data-label="Nhu cầu dòng">{qty(line.ordered_base_qty)} {unit}</td>
                    <td data-label="Bị nhả bởi hồ sơ"><strong>-{qty(line.released_by_damage)} {unit}</strong></td>
                    <td data-label="Đang giữ hiện tại">{qty(line.current_reserved_qty)} {unit}</td>
                    <td data-label="Còn thiếu">
                      {line.shortage_now === null ? '—' : line.shortage_now > 0 ? (
                        <Status variant="warn">Thiếu {qty(line.shortage_now)} {unit}</Status>
                      ) : (
                        <Status variant="ok">Đã đủ giữ</Status>
                      )}
                    </td>
                    <td data-label="Lý do chặn xuất">
                      {line.order_status === 'CANCELLED' ? (
                        <span className="secondary">Đơn đã hủy trước xuất</span>
                      ) : line.shortage_now === null ? (
                        <span className="secondary">Đơn đã bàn giao</span>
                      ) : line.shortage_now > 0 ? (
                        <span className="warning-text">Bị chặn bàn giao do thiếu {qty(line.shortage_now)} {unit} ({record.damage_code}: {record.reason})</span>
                      ) : (
                        <span className="positive">Dòng đã đủ giữ</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        {record.status === 'QUARANTINED' && (
          <Panel
            title="Duyệt hủy hàng hỏng trong kho"
            intro="Quản lý có thể để hồ sơ chờ kiểm tra (Q giữ nguyên) hoặc duyệt hủy: ghi giảm đồng thời H và Q cùng số lượng."
          >
            <div className="panel-body">
              {role === 'MANAGER' ? (
                <WriteOffDamageButton damageId={record.id} />
              ) : (
                <p className="secondary">Đang chờ vai trò <strong>Admin/Manager</strong> duyệt hủy hồ sơ hỏng này. Hàng đang cách ly (Q) không thể bán hoặc giữ cho đơn.</p>
              )}
            </div>
          </Panel>
        )}

        <Panel title="Biến động sổ kho của hồ sơ hỏng" intro="Cách ly tăng Q; nhả giữ giảm R theo dòng bán; duyệt hủy giảm đồng thời H và Q.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Nghiệp vụ</th>
                <th scope="col">Loại số dư</th>
                <th scope="col">Liên kết dòng bán</th>
                <th scope="col">Biến động</th>
                <th scope="col">Ghi nhận</th>
              </tr>
            </thead>
            <tbody>
              {record.movements.map(m => (
                <tr key={m.id}>
                  <th scope="row">{movementLabels[m.movement_type] ?? m.movement_type}<small className="cell-sub code">{m.movement_type}</small></th>
                  <td data-label="Loại số dư">{bucketLabels[m.balance_bucket]} <span className="code secondary">({m.balance_bucket})</span></td>
                  <td data-label="Liên kết dòng bán">
                    {m.order_code ? (
                      <>
                        <Link href={orderUrl(m.order_code)} className="text-link code">{m.order_code}</Link>
                        {m.sales_order_item_id && <small className="cell-sub code">{m.sales_order_item_id}</small>}
                      </>
                    ) : '—'}
                  </td>
                  <td data-label="Biến động"><strong className={m.qty_delta > 0 ? 'positive' : ''}>{signed(m.qty_delta)} {unit}</strong></td>
                  <td data-label="Ghi nhận">{dateTime(m.created_at)}<small className="cell-sub">{m.actor}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
