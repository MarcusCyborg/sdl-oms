'use client';

import { CheckCircle2, RotateCcw, Search, TriangleAlert } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ExecuteResetResponse, ResetAuditRow } from '@/lib/demo-reset/service';

const TOP_LEVEL_ROUTES = new Set([
  '/',
  '/bao-cao',
  '/don-ban',
  '/don-mua',
  '/phieu-nhap',
  '/hang-hong',
  '/phieu-tra',
  '/cong-cu-demo',
]);

export function SidebarResetButton({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<ExecuteResetResponse | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const openConfirm = () => {
    if (!enabled || busy) return;
    setModalError(null);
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
    setModalError(null);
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
      if (!data.ok) {
        setModalError(data.message || 'Không thể khôi phục bộ mẫu demo.');
        return;
      }
      setConfirmOpen(false);
      setToast(data);
      if (TOP_LEVEL_ROUTES.has(pathname)) {
        router.refresh();
      } else {
        router.push('/');
        router.refresh();
      }
    } catch {
      setModalError(
        'Mất kết nối trong khi chờ phản hồi khôi phục. Không tự gửi lại — hãy bấm "Tra cứu trạng thái" để kiểm tra.',
      );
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
        `Mã ${a.request_id.slice(0, 8)}…: ${a.status}${a.epoch_after ? ` · Epoch #${a.epoch_after}` : ''}${a.error_message ? ` · ${a.error_message}` : ''}`,
      );
      if (a.status === 'SUCCEEDED') {
        setConfirmOpen(false);
        if (TOP_LEVEL_ROUTES.has(pathname)) {
          router.refresh();
        } else {
          router.push('/');
          router.refresh();
        }
      }
    } catch {
      setLookupMessage('Không tra cứu được trạng thái do lỗi mạng.');
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="sidebar-reset-btn"
        disabled={!enabled || busy}
        onClick={openConfirm}
        title={enabled ? 'Đưa dữ liệu demo về mốc 12 tuần ban đầu' : 'Khôi phục demo đang tắt trên môi trường này'}
      >
        <RotateCcw size={15} aria-hidden="true" />
        <span>{busy ? 'Đang reset...' : 'Reset demo'}</span>
      </button>

      {confirmOpen && typeof document !== 'undefined' &&
        createPortal(
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sidebar-reset-title"
            aria-describedby="sidebar-reset-desc"
          >
            <div className="modal-card">
              <h3 id="sidebar-reset-title">Xác nhận reset demo</h3>
              <p id="sidebar-reset-desc">
                Khôi phục bộ mẫu 12 tuần? Thao tác thử của tất cả người dùng bản demo sẽ mất.
              </p>
              {pendingRequestId && (
                <div className="code secondary" style={{ fontSize: 12 }}>
                  Mã yêu cầu: {pendingRequestId}
                </div>
              )}
              {modalError && (
                <div className="banner banner-error" role="alert">
                  <TriangleAlert size={16} aria-hidden="true" />
                  <div style={{ display: 'grid', gap: 6 }}>
                    <strong>Không thể khôi phục bộ mẫu demo</strong>
                    <span>{modalError}</span>
                    {pendingRequestId && (
                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={lookupStatus}
                          disabled={lookingUp}
                        >
                          <Search size={14} aria-hidden="true" />
                          {lookingUp ? 'Đang tra cứu...' : 'Tra cứu trạng thái'}
                        </button>
                      </div>
                    )}
                    {lookupMessage && <span className="secondary">{lookupMessage}</span>}
                  </div>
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
          </div>,
          document.body,
        )}

      {toast && typeof document !== 'undefined' &&
        createPortal(
          <div className="demo-reset-toast" role="status">
            <CheckCircle2 size={18} style={{ color: 'var(--ok)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <div style={{ display: 'grid', gap: 3, minWidth: 0 }}>
              <strong>Khôi phục bộ mẫu demo thành công</strong>
              <span>{toast.message}</span>
              <span className="code secondary" style={{ fontSize: 12 }}>
                {toast.epochAfter ? `Epoch #${toast.epochAfter}` : ''}
                {typeof toast.durationMs === 'number' ? ` · ${toast.durationMs} ms` : ''}
              </span>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
