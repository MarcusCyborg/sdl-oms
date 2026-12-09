'use client';

import { CheckCircle2, PackageCheck, Send, TriangleAlert, XCircle } from 'lucide-react';
import { useActionState } from 'react';
import {
  cancelOrderAction,
  completeOrderAction,
  confirmOrderAction,
  dispatchOrderAction,
  startPackingAction,
} from '@/app/actions';
import { DatasetEpochInput } from '@/components/dataset-epoch-provider';
import { qty, unitLabel } from '@/lib/format';

export function ConfirmOrderButton({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState(confirmOrderAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-warn" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Chưa thể xác nhận đơn</strong>
            <span>{state.message}</span>
            {state.shortages && state.shortages.length > 0 && (
              <ul className="banner-list">
                {state.shortages.map(item => (
                  <li key={item.sku}>
                    <span className="code">{item.sku}</span> ({item.name}): cần {qty(item.demanded)} {unitLabel(item.baseUnit)}, khả dụng {qty(item.available)} → <strong>thiếu {qty(item.shortage)} {unitLabel(item.baseUnit)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="orderId" value={orderId} />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <CheckCircle2 size={16} aria-hidden="true" />
          {pending ? 'Đang xác nhận...' : 'Xác nhận đơn'}
        </button>
      </form>
    </div>
  );
}

export function StartPackingButton({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState(startPackingAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể chuyển trạng thái</strong><span>{state.message}</span></div>
        </div>
      )}
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="orderId" value={orderId} />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <PackageCheck size={16} aria-hidden="true" />
          {pending ? 'Đang cập nhật...' : 'Chuyển sang Đang soạn (Packing)'}
        </button>
      </form>
    </div>
  );
}

export function DispatchOrderForm({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState(dispatchOrderAction, null);
  return (
    <form action={action} style={{ display: 'grid', gap: 12 }}>
      <DatasetEpochInput />
      <input type="hidden" name="orderId" value={orderId} />
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể bàn giao</strong><span>{state.message}</span></div>
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="carrier-method">Phương thức vận chuyển</label>
          <input
            id="carrier-method"
            name="carrierMethod"
            defaultValue="Xe tải nội bộ"
            placeholder="Ví dụ: Xe tải nội bộ / Giao hàng nhanh"
            required
          />
        </div>
        <div className="field">
          <label htmlFor="tracking-code">Mã vận chuyển (tùy chọn)</label>
          <input
            id="tracking-code"
            name="trackingCode"
            placeholder="Ví dụ: VDN-2026-001"
          />
        </div>
      </div>
      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Send size={16} aria-hidden="true" />
          {pending ? 'Đang bàn giao...' : 'Bàn giao vận chuyển'}
        </button>
      </div>
    </form>
  );
}

export function CompleteOrderButton({ orderId, shipmentCode }: { orderId: string; shipmentCode?: string }) {
  const [state, action, pending] = useActionState(completeOrderAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể hoàn tất</strong><span>{state.message}</span></div>
        </div>
      )}
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="orderId" value={orderId} />
        {shipmentCode && <input type="hidden" name="shipmentCode" value={shipmentCode} />}
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <CheckCircle2 size={16} aria-hidden="true" />
          {pending ? 'Đang cập nhật...' : 'Đánh dấu giao thành công'}
        </button>
      </form>
    </div>
  );
}

export function CancelOrderButton({ orderId, status }: { orderId: string; status: string }) {
  const [state, action, pending] = useActionState(cancelOrderAction, null);
  const willRelease = status === 'CONFIRMED' || status === 'PACKING';
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể hủy đơn</strong><span>{state.message}</span></div>
        </div>
      )}
      <p className="secondary" style={{ fontSize: 13 }}>
        {willRelease
          ? 'Hủy đơn trước bàn giao sẽ nhả đúng phần đang giữ (R), giữ nguyên tồn vật lý (H) và chuyển invoice gốc sang Void (giữ nguyên mã).'
          : 'Hủy đơn nháp chỉ đổi trạng thái sang Đã hủy, không sinh invoice hoặc biến động kho.'}
      </p>
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="orderId" value={orderId} />
        <button type="submit" className="btn btn-ghost" disabled={pending}>
          <XCircle size={16} aria-hidden="true" />
          {pending ? 'Đang hủy đơn...' : 'Hủy đơn hàng'}
        </button>
      </form>
    </div>
  );
}
