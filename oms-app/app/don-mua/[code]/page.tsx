import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import {
  ClosePurchaseOrderButton,
  ManagerPurchaseReviewForm,
  ReceiveGoodsForm,
  SendPurchaseOrderButton,
  SubmitPurchaseOrderButton,
} from '@/components/purchase-actions';
import { PurchaseOrderForm } from '@/components/purchase-form';
import { RelatedDraftsPanel } from '@/components/related-drafts-panel';
import { PageHead, Panel, Status } from '@/components/ui';
import { getPurchaseOrder, getPurchaseOrderFormOptions } from '@/lib/data';
import {
  dateTime,
  poListUrl,
  poStatusLabel,
  poStatusVariant,
  qty,
  receiptUrl,
  skuUrl,
  unitLabel,
} from '@/lib/format';
import { getRole } from '@/lib/session';

const noticeMap: Record<string, { variant: 'ok' | 'warn'; title: string; text: string }> = {
  saved: { variant: 'ok', title: 'Đã lưu PO Draft', text: 'Đơn mua đang ở trạng thái Nháp, chưa trình duyệt và chưa tính hàng đang về.' },
  submitted: { variant: 'ok', title: 'Đã trình duyệt đơn mua', text: 'Quản lý có thể duyệt hoặc trả sửa về Draft.' },
  returned: { variant: 'warn', title: 'Đã trả sửa về Draft', text: 'Kho có thể chỉnh sửa dòng hàng/số lượng rồi trình duyệt lại.' },
  approved: { variant: 'ok', title: 'Đã duyệt đơn mua', text: 'Trạng thái hiển thị “Đã duyệt, chờ gửi”. Kho cần xác nhận đã gửi NCC để bắt đầu tính hàng đang về.' },
  'already-approved': { variant: 'warn', title: 'Đơn mua đã được duyệt trước đó', text: 'Đang chờ Kho xác nhận gửi nhà cung cấp.' },
  sent: { variant: 'ok', title: 'Đã xác nhận gửi nhà cung cấp', text: 'Đơn mua chuyển Đang mở (OPEN) và bắt đầu tính hàng đang về.' },
  'already-sent': { variant: 'warn', title: 'Đơn mua đã được xác nhận gửi trước đó', text: 'Có thể tiến hành ghi nhận phiếu nhập theo từng đợt.' },
  received: { variant: 'ok', title: 'Đã ghi nhận phiếu nhập kho', text: 'Đã cộng tồn vật lý (H), ghi nhận nhật ký STOCK_IN / ON_HAND và cập nhật trạng thái PO.' },
  'already-received': { variant: 'warn', title: 'Lần nhận hàng này đã được ghi nhận trước đó', text: 'Hệ thống giữ nguyên phiếu nhập đã tạo và không cộng tồn vật lý lần hai.' },
  closed: { variant: 'ok', title: 'Đã đóng sớm đơn mua', text: 'Lượng đang về của PO đã chuyển về 0; lịch sử phiếu nhập và số chưa giao được giữ nguyên.' },
  'already-closed': { variant: 'warn', title: 'Đơn mua đã đóng trước đó', text: 'Không phát sinh thêm phiếu nhập hay biến động kho.' },
};

export default async function PurchasePage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ notice?: string | string[]; receipt?: string | string[] }>;
}) {
  const [{ code }, query, role] = await Promise.all([params, searchParams, getRole()]);
  const po = await getPurchaseOrder(code);
  if (!po) notFound();

  const noticeKey = typeof query.notice === 'string' ? query.notice : undefined;
  const notice = noticeKey ? noticeMap[noticeKey] : undefined;
  const receiptHighlight = typeof query.receipt === 'string' ? query.receipt : undefined;

  const canEditDraft = role === 'WAREHOUSE' && po.status === 'DRAFT' && !po.approved_by && !po.sent_at;
  const canManagerReview = role === 'MANAGER' && po.status === 'PENDING_APPROVAL' && !po.approved_by && !po.sent_at;
  const awaitingSend = po.status === 'PENDING_APPROVAL' && Boolean(po.approved_by) && !po.sent_at;
  const canReceiveOrClose =
    role === 'WAREHOUSE' && Boolean(po.sent_at) && (po.status === 'OPEN' || po.status === 'PARTIALLY_RECEIVED');

  const formOptions = canEditDraft ? await getPurchaseOrderFormOptions() : null;
  const submissionToken = canReceiveOrClose ? randomUUID() : '';

  return (
    <>
      <PageHead
        title={po.po_code}
        description={`Đơn mua · ${po.supplier}`}
        tag={
          <Status variant={poStatusVariant(po.status, po.approved_by, po.sent_at)}>
            {poStatusLabel(po.status, po.approved_by, po.sent_at)}
          </Status>
        }
        back={{ href: poListUrl, label: 'Đơn mua' }}
      />

      <div className="detail-stack">
        {notice && (
          <div className={`banner ${notice.variant === 'ok' ? 'banner-ok' : 'banner-warn'}`} role="status">
            {notice.variant === 'ok' ? <CheckCircle2 size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
            <div>
              <strong>{notice.title}</strong>
              <span>
                {notice.text}
                {receiptHighlight && (
                  <>
                    {' '}Phiếu vừa ghi nhận:{' '}
                    <Link href={receiptUrl(receiptHighlight)} className="text-link code">
                      {receiptHighlight}
                    </Link>.
                  </>
                )}
              </span>
            </div>
          </div>
        )}

        {po.review_note && po.status === 'DRAFT' && (
          <div className="banner banner-warn" role="status">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Quản lý yêu cầu chỉnh sửa lại đề nghị mua</strong>
              <span>{po.review_note}</span>
            </div>
          </div>
        )}

        <Panel title="Thông tin đơn mua">
          <dl className="document-fields">
            <div><dt>Nhà cung cấp</dt><dd>{po.supplier}</dd></div>
            <div><dt>Người lập / Thời điểm</dt><dd>{po.created_by_name} · {dateTime(po.created_at)}</dd></div>
            <div>
              <dt>Quản lý duyệt</dt>
              <dd>
                {po.approved_by_name
                  ? `${po.approved_by_name}${po.approved_at ? ` · ${dateTime(po.approved_at)}` : ''}`
                  : <span className="secondary">Chưa duyệt</span>}
              </dd>
            </div>
            <div><dt>Đã gửi nhà cung cấp</dt><dd>{po.sent_at ? dateTime(po.sent_at) : 'Chưa gửi'}</dd></div>
            <div><dt>Đóng đơn</dt><dd>{po.closed_at ? dateTime(po.closed_at) : 'Chưa đóng'}</dd></div>
            <div><dt>Lý do mua</dt><dd>{po.reason ?? <span className="secondary">—</span>}</dd></div>
          </dl>
        </Panel>

        <Panel title="Tiến độ nhận" intro="Theo dõi số đặt, đã nhận, chưa giao và lượng đang về theo từng dòng.">
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Quy cách đặt</th>
                <th scope="col">Đã đặt</th>
                <th scope="col">Đã nhận</th>
                <th scope="col">Chưa giao</th>
                <th scope="col">Đang về</th>
              </tr>
            </thead>
            <tbody>
              {po.lines.map(line => {
                const unit = unitLabel(line.base_unit);
                return (
                  <tr key={line.id}>
                    <th scope="row">
                      <Link href={skuUrl(line.sku)} className="text-link code">{line.sku}</Link>
                      <small className="cell-sub">{line.name}</small>
                    </th>
                    <td data-label="Quy cách đặt">{qty(line.input_qty)} {line.unit_name} ({qty(line.base_qty_per_unit_snapshot)} {unit})</td>
                    <td data-label="Đã đặt">{qty(line.ordered)} {unit}</td>
                    <td data-label="Đã nhận"><strong>{qty(line.received)} {unit}</strong></td>
                    <td data-label="Chưa giao">{qty(line.undelivered)} {unit}</td>
                    <td data-label="Đang về">{qty(line.incoming)} {unit}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        {canEditDraft && (
          <Panel title="Trình duyệt đơn mua" intro="Gửi đề nghị mua hiện tại lên Quản lý phê duyệt.">
            <div className="panel-body">
              <SubmitPurchaseOrderButton poId={po.id} />
            </div>
          </Panel>
        )}

        {canEditDraft && formOptions && (
          <Panel title="Chỉnh sửa PO Draft" intro="Có thể đổi nhà cung cấp, lý do mua hoặc dòng sản phẩm trước khi trình và duyệt.">
            <PurchaseOrderForm
              suppliers={formOptions.suppliers}
              units={formOptions.units}
              initialPo={{
                id: po.id,
                supplier_id: po.supplier_id,
                reason: po.reason,
                lines: po.lines.map(l => ({
                  product_unit_id: l.product_unit_id,
                  input_qty: l.input_qty,
                })),
              }}
            />
          </Panel>
        )}

        {canManagerReview && (
          <Panel title="Phê duyệt đề nghị mua" intro="Duyệt để cho phép Kho xác nhận gửi NCC, hoặc trả sửa về Draft.">
            <div className="panel-body">
              <ManagerPurchaseReviewForm poId={po.id} />
            </div>
          </Panel>
        )}

        {awaitingSend && (
          <Panel
            title="Chờ Kho xác nhận gửi nhà cung cấp"
            intro="Quản lý đã duyệt PO (khóa sửa dòng). Hàng đang về chỉ được tính sau khi Kho xác nhận đã gửi NCC."
          >
            <div className="panel-body">
              {role === 'WAREHOUSE' ? (
                <SendPurchaseOrderButton poId={po.id} />
              ) : (
                <p className="secondary">Đang chờ vai trò Warehouse Staff bấm “Xác nhận đã gửi NCC”.</p>
              )}
            </div>
          </Panel>
        )}

        {canReceiveOrClose && (
          <>
            <Panel
              title="Ghi nhận phiếu nhập kho"
              intro="Chọn đơn vị nhận (cùng SKU) và số thực nhận cho từng dòng còn lại. Có thể nhận nhiều đợt."
            >
              <div className="panel-body">
                <ReceiveGoodsForm
                  poId={po.id}
                  lines={po.lines}
                  receivableUnits={po.receivableUnits}
                  submissionToken={submissionToken}
                />
              </div>
            </Panel>

            <Panel title="Đóng sớm đơn mua" intro="Dùng khi nhà cung cấp ngừng giao phần còn lại.">
              <div className="panel-body">
                <ClosePurchaseOrderButton poId={po.id} />
              </div>
            </Panel>
          </>
        )}

        <Panel title="Phiếu nhập liên quan">
          <ul className="document-list">
            {po.receipts.length ? (
              po.receipts.map(gr => (
                <li key={gr.receipt_code}>
                  <Link href={receiptUrl(gr.receipt_code)} className="text-link code">{gr.receipt_code}</Link>
                  <span>
                    {qty(gr.total_received)} đv cơ sở · {gr.actor} · {dateTime(gr.received_at)}
                  </span>
                </li>
              ))
            ) : (
              <li>Chưa có phiếu nhập.</li>
            )}
          </ul>
        </Panel>

        <RelatedDraftsPanel
          drafts={po.suggestedDrafts}
          title="Đơn bán nháp liên quan cần Sales xác nhận lại"
          intro="Sau khi nhập hàng, chỉ khi Sales chủ động xác nhận lại đơn nháp thì hệ thống mới giữ hàng và cấp invoice."
        />
      </div>
    </>
  );
}
