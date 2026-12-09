'use client';

import { CheckCircle2, Lock, PackagePlus, RotateCcw, Send, TriangleAlert } from 'lucide-react';
import { useActionState, useMemo, useState } from 'react';
import {
  approvePurchaseOrderAction,
  closePurchaseOrderAction,
  receiveGoodsReceiptAction,
  returnPurchaseOrderAction,
  sendPurchaseOrderAction,
  submitPurchaseOrderAction,
} from '@/app/actions';
import { DatasetEpochInput } from '@/components/dataset-epoch-provider';
import type { PurchaseLine, ReceivableUnitOption } from '@/lib/data';
import { qty, unitLabel } from '@/lib/format';

export function SubmitPurchaseOrderButton({ poId }: { poId: string }) {
  const [state, action, pending] = useActionState(submitPurchaseOrderAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể trình duyệt PO</strong><span>{state.message}</span></div>
        </div>
      )}
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="poId" value={poId} />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Send size={16} aria-hidden="true" />
          {pending ? 'Đang trình duyệt...' : 'Trình duyệt PO'}
        </button>
      </form>
    </div>
  );
}

export function ManagerPurchaseReviewForm({ poId }: { poId: string }) {
  const [approveState, approveAction, approvePending] = useActionState(approvePurchaseOrderAction, null);
  const [returnState, returnAction, returnPending] = useActionState(returnPurchaseOrderAction, null);
  const [reviewNote, setReviewNote] = useState('');
  const busy = approvePending || returnPending;
  const err = (approveState && !approveState.ok ? approveState.message : null) ??
    (returnState && !returnState.ok ? returnState.message : null);

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể xử lý PO</strong><span>{err}</span></div>
        </div>
      )}
      <div className="field">
        <label htmlFor="po-review-note">Ghi chú phê duyệt hoặc lý do trả sửa (tùy chọn)</label>
        <input
          id="po-review-note"
          value={reviewNote}
          onChange={e => setReviewNote(e.currentTarget.value)}
          placeholder="Ví dụ: Điều chỉnh số lượng hoặc Duyệt đặt hàng"
          maxLength={200}
        />
      </div>
      <div className="inline-actions">
        <form action={approveAction}>
          <DatasetEpochInput />
          <input type="hidden" name="poId" value={poId} />
          <input type="hidden" name="reviewNote" value={reviewNote} />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <CheckCircle2 size={16} aria-hidden="true" />
            {approvePending ? 'Đang duyệt...' : 'Duyệt PO'}
          </button>
        </form>
        <form action={returnAction}>
          <DatasetEpochInput />
          <input type="hidden" name="poId" value={poId} />
          <input type="hidden" name="reviewNote" value={reviewNote} />
          <button type="submit" className="btn btn-secondary" disabled={busy}>
            <RotateCcw size={16} aria-hidden="true" />
            {returnPending ? 'Đang trả sửa...' : 'Trả sửa về Draft'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function SendPurchaseOrderButton({ poId }: { poId: string }) {
  const [state, action, pending] = useActionState(sendPurchaseOrderAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể xác nhận gửi NCC</strong><span>{state.message}</span></div>
        </div>
      )}
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="poId" value={poId} />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Send size={16} aria-hidden="true" />
          {pending ? 'Đang cập nhật...' : 'Xác nhận đã gửi NCC'}
        </button>
      </form>
    </div>
  );
}

type ReceiptRowState = {
  poItemId: string;
  receivedUnitId: string;
  inputQty: string;
};

export function ReceiveGoodsForm({
  poId,
  lines,
  receivableUnits,
  submissionToken,
}: {
  poId: string;
  lines: PurchaseLine[];
  receivableUnits: ReceivableUnitOption[];
  submissionToken: string;
}) {
  const openLines = useMemo(() => lines.filter(l => l.undelivered > 0), [lines]);
  const [state, action, pending] = useActionState(receiveGoodsReceiptAction, null);
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Record<string, ReceiptRowState>>(() =>
    Object.fromEntries(
      openLines.map(line => [
        line.id,
        {
          poItemId: line.id,
          receivedUnitId: line.product_unit_id,
          inputQty: '',
        },
      ]),
    ),
  );

  const unitMap = useMemo(() => new Map(receivableUnits.map(u => [u.id, u])), [receivableUnits]);
  const unitsByProduct = useMemo(() => {
    const map = new Map<string, ReceivableUnitOption[]>();
    for (const u of receivableUnits) {
      const list = map.get(u.product_id);
      if (list) list.push(u);
      else map.set(u.product_id, [u]);
    }
    return map;
  }, [receivableUnits]);

  const serializedLines = JSON.stringify(
    openLines.map(line => {
      const r = rows[line.id];
      return {
        poItemId: line.id,
        receivedUnitId: r?.receivedUnitId ?? line.product_unit_id,
        inputQty: r?.inputQty ?? '',
      };
    }),
  );

  const updateRow = (poItemId: string, patch: Partial<ReceiptRowState>) => {
    setRows(prev => ({
      ...prev,
      [poItemId]: {
        ...(prev[poItemId] ?? { poItemId, receivedUnitId: '', inputQty: '' }),
        ...patch,
      },
    }));
  };

  return (
    <form action={action} style={{ display: 'grid', gap: 14 }}>
      <DatasetEpochInput />
      <input type="hidden" name="poId" value={poId} />
      <input type="hidden" name="idempotencyKey" value={submissionToken} />
      <input type="hidden" name="linesJson" value={serializedLines} />

      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể ghi nhận phiếu nhập</strong><span>{state.message}</span></div>
        </div>
      )}

      <div className="field">
        <label htmlFor="gr-note">Ghi chú phiếu nhập (tùy chọn)</label>
        <input
          id="gr-note"
          name="note"
          value={note}
          onChange={e => setNote(e.currentTarget.value)}
          placeholder="Ví dụ: Nhận đợt 1 tại cổng kho"
          maxLength={200}
        />
      </div>

      <div className="line-rows" style={{ marginTop: 0 }}>
        {openLines.map((line, index) => {
          const rowState = rows[line.id] ?? { poItemId: line.id, receivedUnitId: line.product_unit_id, inputQty: '' };
          const skuUnits = unitsByProduct.get(line.product_id) ?? [];
          const selectedUnit = unitMap.get(rowState.receivedUnitId);
          const parsedQty = Number(rowState.inputQty);
          const receivingBase =
            selectedUnit && rowState.inputQty.trim() !== '' && Number.isFinite(parsedQty) && parsedQty > 0
              ? Math.trunc(parsedQty) * selectedUnit.base_qty_per_unit
              : 0;
          const baseUnitName = unitLabel(line.base_unit);
          const exceeds = receivingBase > line.undelivered;
          return (
            <div key={line.id} className="receipt-line-card">
              <div>
                <div className="code"><strong>{line.sku}</strong> · {line.name}</div>
                <div className="secondary" style={{ fontSize: 12, marginTop: 4 }}>
                  Đã đặt: {qty(line.ordered)} {baseUnitName} · Đã nhận: {qty(line.received)} {baseUnitName} ·{' '}
                  <strong>Còn lại: {qty(line.undelivered)} {baseUnitName}</strong>
                </div>
              </div>

              <div className="field">
                <label htmlFor={`recv-unit-${line.id}`}>Đơn vị nhận ({line.sku})</label>
                <select
                  id={`recv-unit-${line.id}`}
                  value={rowState.receivedUnitId}
                  onChange={e => updateRow(line.id, { receivedUnitId: e.currentTarget.value })}
                >
                  {skuUnits.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.unit_name} ({u.base_qty_per_unit} {baseUnitName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`recv-qty-${line.id}`}>Số thực nhận ({line.sku})</label>
                <input
                  id={`recv-qty-${line.id}`}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="0"
                  value={rowState.inputQty}
                  onChange={e => updateRow(line.id, { inputQty: e.currentTarget.value })}
                  aria-describedby={`recv-meta-${index}`}
                />
              </div>

              <div id={`recv-meta-${index}`} className="line-meta">
                <span>
                  Quy đổi nhập lần này:{' '}
                  <strong className={exceeds ? 'warning-text' : receivingBase > 0 ? 'positive' : ''}>
                    {qty(receivingBase)} {baseUnitName}
                  </strong>
                </span>
                {exceeds && (
                  <span className="warning-text">
                    Vượt phần còn lại ({qty(line.undelivered)} {baseUnitName})
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <PackagePlus size={16} aria-hidden="true" />
          {pending ? 'Đang ghi nhận...' : 'Ghi nhận phiếu nhập'}
        </button>
      </div>
    </form>
  );
}

export function ClosePurchaseOrderButton({ poId }: { poId: string }) {
  const [state, action, pending] = useActionState(closePurchaseOrderAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể đóng sớm PO</strong><span>{state.message}</span></div>
        </div>
      )}
      <p className="secondary" style={{ fontSize: 13 }}>
        Nếu nhà cung cấp không giao phần còn lại, đóng sớm để đưa lượng đang về của PO về 0; lịch sử phiếu nhập và số chưa giao vẫn được giữ nguyên.
      </p>
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="poId" value={poId} />
        <button type="submit" className="btn btn-ghost" disabled={pending}>
          <Lock size={16} aria-hidden="true" />
          {pending ? 'Đang đóng PO...' : 'Đóng sớm PO'}
        </button>
      </form>
    </div>
  );
}
