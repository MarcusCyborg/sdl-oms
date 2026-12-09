'use client';

import { CheckCircle2, RefreshCw, RotateCcw, Search, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Panel, Status } from '@/components/ui';
import type { DemoToolsOverview, ExecuteResetResponse, ResetAuditRow } from '@/lib/demo-reset/service';
import { dateTime } from '@/lib/format';

function statusBadge(status: ResetAuditRow['status']) {
  if (status === 'SUCCEEDED') return <Status variant="ok">Thành công</Status>;
  if (status === 'IN_PROGRESS') return <Status variant="warn">Đang xử lý</Status>;
  if (status === 'REJECTED') return <Status variant="warn">Từ chối</Status>;
  return <Status variant="danger">Thất bại (đã rollback)</Status>;
}

export function DemoResetPanel({ overview }: { overview: DemoToolsOverview }) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [result, setResult] = useState<ExecuteResetResponse | null>(null);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);

  const openConfirm = () => {
    setResult(null);
    setLookupMessage(null);
    setPendingRequestId(crypto.randomUUID());
    setConfirmOpen(true);
  };

  const closeConfirm = () => {
    if (busy) return;
    setConfirmOpen(false);
  };

  const runReset = async () => {
    if (busy) return;
    const reqId = pendingRequestId ?? crypto.randomUUID();
    setPendingRequestId(reqId);
    setBusy(true);
    setLookupMessage(null);

    try {
      const res = await fetch('/api/demo/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OMS-CSRF': '1',
        },
        body: JSON.stringify({ requestId: reqId }),
      });
      const data = (await res.json()) as ExecuteResetResponse;
      setResult(data);
      setConfirmOpen(false);
      if (data.ok) {
        router.refresh();
      }
    } catch {
      setConfirmOpen(false);
      setResult({
        ok: false,
        status: 'FAILED',
        requestId: reqId,
        errorCode: 'NETWORK_INTERRUPTED',
        message:
          'Mất kết nối trong khi chờ phản hồi khôi phục. Không tự gửi lại — hãy bấm "Tra cứu trạng thái yêu cầu" để kiểm tra kết quả.',
      });
    } finally {
      setBusy(false);
    }
  };

  const lookupStatus = async () => {
    if (!pendingRequestId || lookingUp) return;
    setLookingUp(true);
    setLookupMessage(null);
    try {
      const res = await fetch(`/api/demo/reset?requestId=${encodeURIComponent(pendingRequestId)}`, {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await res.json()) as { ok: boolean; audit?: ResetAuditRow; message?: string };
      if (!data.ok || !data.audit) {
        setLookupMessage(data.message ?? 'Không tìm thấy trạng thái cho mã yêu cầu này.');
        return;
      }
      const a = data.audit;
      setLookupMessage(
        `Mã ${a.request_id.slice(0, 8)}…: trạng thái ${a.status}${a.epoch_after ? ` · Phiên bản dữ liệu #${a.epoch_after}` : ''}${a.error_message ? ` · ${a.error_message}` : ''}`,
      );
      if (a.status === 'SUCCEEDED') {
        router.refresh();
      }
    } catch {
      setLookupMessage('Không tra cứu được trạng thái do lỗi mạng.');
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <div className="detail-stack">
      <Panel
        title="Khôi phục bộ mẫu 12 tuần"
        intro="Đưa toàn bộ dữ liệu OMS về đúng snapshot gốc (38 đơn bán, LNS259 cuối kỳ 73 gói, PO-0009 & PO-0010 chờ duyệt) trong một transaction nguyên tử."
        action={
          <button
            type="button"
            className="btn btn-primary"
            disabled={!overview.readyToReset || busy}
            onClick={openConfirm}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {busy ? 'Đang khôi phục...' : 'Khôi phục demo'}
          </button>
        }
      >
        <div className="panel-body" style={{ display: 'grid', gap: 14 }}>
          {!overview.readyToReset && (
            <div className="banner banner-warn" role="status">
              <ShieldAlert size={18} aria-hidden="true" />
              <div>
                <strong>Nút Khôi phục demo hiện đang tắt hoặc thiếu điều kiện</strong>
                <span>Các điều kiện còn thiếu trên môi trường này:</span>
                <ul className="banner-list">
                  {overview.blockingReasons.map(reason => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {result && (
            <div className={`banner ${result.ok ? 'banner-ok' : 'banner-error'}`} role="status">
              {result.ok ? <CheckCircle2 size={18} aria-hidden="true" /> : <TriangleAlert size={18} aria-hidden="true" />}
              <div style={{ display: 'grid', gap: 6 }}>
                <strong>
                  {result.ok ? 'Khôi phục bộ mẫu demo thành công' : 'Không thể khôi phục bộ mẫu demo'}
                </strong>
                <span>{result.message}</span>
                <span className="code secondary" style={{ fontSize: 12 }}>
                  Mã yêu cầu: {result.requestId}
                  {result.epochAfter ? ` · Epoch dữ liệu: #${result.epochAfter}` : ''}
                  {typeof result.durationMs === 'number' ? ` · Thời gian: ${result.durationMs} ms` : ''}
                  {result.replayed ? ' · (Kết quả idempotent từ lần chạy trước)' : ''}
                </span>
                {!result.ok && pendingRequestId && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={lookupStatus}
                      disabled={lookingUp}
                    >
                      <Search size={14} aria-hidden="true" />
                      {lookingUp ? 'Đang tra cứu...' : 'Tra cứu trạng thái yêu cầu'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {lookupMessage && (
            <div className="banner banner-warn" role="status">
              <RefreshCw size={16} aria-hidden="true" />
              <div>
                <strong>Kết quả tra cứu theo mã yêu cầu</strong>
                <span>{lookupMessage}</span>
              </div>
            </div>
          )}

          <p className="secondary" style={{ fontSize: 13 }}>
            Mỗi lần khôi phục khóa đồng thời các thao tác ghi đang mở, đặt lại 19 bảng dữ liệu nghiệp vụ và 7 bộ đếm mã chứng từ, kiểm đối soát sổ kho + số liệu báo cáo trước khi commit. Nhật ký kiểm toán reset và cấu trúc hệ thống được giữ nguyên.
          </p>
        </div>
      </Panel>

      <Panel
        title="Nhật ký khôi phục gần đây"
        intro="Lưu bền ngoài tập bảng dữ liệu bị reset để truy vết thao tác và hỗ trợ tra cứu khi mất kết nối."
      >
        {overview.recentAudits.length === 0 ? (
          <div className="panel-body">
            <p className="secondary">Chưa có lượt khôi phục demo nào được ghi nhận trên môi trường này.</p>
          </div>
        ) : (
          <table className="data-table stack-table">
            <thead>
              <tr>
                <th scope="col">Thời điểm</th>
                <th scope="col">Người thực hiện</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Epoch</th>
                <th scope="col">Thời lượng</th>
                <th scope="col">Mã yêu cầu</th>
              </tr>
            </thead>
            <tbody>
              {overview.recentAudits.map(audit => (
                <tr key={audit.id}>
                  <th scope="row">{dateTime(audit.started_at)}</th>
                  <td data-label="Người thực hiện">{audit.actor_email || audit.actor_user_id}</td>
                  <td data-label="Trạng thái">
                    {statusBadge(audit.status)}
                    {audit.error_message && <small className="cell-sub">{audit.error_message}</small>}
                  </td>
                  <td data-label="Epoch">
                    {audit.epoch_before && audit.epoch_after
                      ? `#${audit.epoch_before} → #${audit.epoch_after}`
                      : audit.epoch_before
                        ? `#${audit.epoch_before}`
                        : '—'}
                  </td>
                  <td data-label="Thời lượng">
                    {typeof audit.duration_ms === 'number' ? `${audit.duration_ms} ms` : '—'}
                  </td>
                  <td data-label="Mã yêu cầu" className="code">
                    {audit.request_id.slice(0, 8)}…
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      {confirmOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="demo-reset-modal-title"
          aria-describedby="demo-reset-modal-desc"
        >
          <div className="modal-card">
            <h3 id="demo-reset-modal-title">Xác nhận khôi phục bộ mẫu demo</h3>
            <p id="demo-reset-modal-desc">
              Khôi phục bộ mẫu 12 tuần? Thao tác thử của tất cả người dùng bản demo sẽ mất.
            </p>
            {pendingRequestId && (
              <div className="code secondary" style={{ fontSize: 12 }}>
                Mã yêu cầu: {pendingRequestId}
              </div>
            )}
            <div className="inline-actions" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeConfirm}
                disabled={busy}
              >
                Giữ nguyên
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={runReset}
                disabled={busy}
              >
                {busy ? 'Đang khôi phục...' : 'Khôi phục demo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
