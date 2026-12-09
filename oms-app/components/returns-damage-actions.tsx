'use client';

import { AlertTriangle, CheckCircle2, PackageCheck, RotateCcw, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useActionState, useMemo, useState } from 'react';
import {
  createDamageRecordAction,
  createSalesReturnAction,
  replenishOrderAction,
  writeOffDamageRecordAction,
  writeOffSalesReturnDamagedAction,
} from '@/app/actions';
import { DatasetEpochInput } from '@/components/dataset-epoch-provider';
import type { DamageFormOption } from '@/lib/data';
import { qty, unitLabel } from '@/lib/format';

type ShipmentLineForReturn = {
  id: string;
  sales_order_item_id: string;
  sku: string;
  product_name: string;
  base_unit: string;
  shipped_base_qty: number;
};

type ReturnRowState = {
  shipmentItemId: string;
  sellableBaseQty: string;
  damagedBaseQty: string;
  reason: string;
};

export function CreateReturnForm({
  shipmentId,
  lines,
  submissionToken,
}: {
  shipmentId: string;
  lines: ShipmentLineForReturn[];
  submissionToken: string;
}) {
  const [state, action, pending] = useActionState(createSalesReturnAction, null);
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Record<string, ReturnRowState>>(() =>
    Object.fromEntries(
      lines.map(l => [
        l.id,
        { shipmentItemId: l.id, sellableBaseQty: '', damagedBaseQty: '', reason: '' },
      ]),
    ),
  );

  const serializedLines = JSON.stringify(
    lines.map(l => {
      const r = rows[l.id];
      return {
        shipmentItemId: l.id,
        sellableBaseQty: r?.sellableBaseQty ?? '',
        damagedBaseQty: r?.damagedBaseQty ?? '',
        reason: r?.reason ?? '',
      };
    }),
  );

  const updateRow = (shipmentItemId: string, patch: Partial<ReturnRowState>) => {
    setRows(prev => ({
      ...prev,
      [shipmentItemId]: {
        ...(prev[shipmentItemId] ?? { shipmentItemId, sellableBaseQty: '', damagedBaseQty: '', reason: '' }),
        ...patch,
      },
    }));
  };

  return (
    <form action={action} style={{ display: 'grid', gap: 14 }}>
      <DatasetEpochInput />
      <input type="hidden" name="shipmentId" value={shipmentId} />
      <input type="hidden" name="idempotencyKey" value={submissionToken} />
      <input type="hidden" name="linesJson" value={serializedLines} />

      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể ghi nhận trả hàng</strong><span>{state.message}</span></div>
        </div>
      )}

      <div className="field">
        <label htmlFor="ret-note">Ghi chú phiếu trả (tùy chọn)</label>
        <input
          id="ret-note"
          name="note"
          value={note}
          onChange={e => setNote(e.currentTarget.value)}
          placeholder="Ví dụ: Khách trả lại sau giao hàng"
          maxLength={200}
        />
      </div>

      <div className="line-rows" style={{ marginTop: 0 }}>
        {lines.map((line, index) => {
          const row = rows[line.id] ?? { shipmentItemId: line.id, sellableBaseQty: '', damagedBaseQty: '', reason: '' };
          const base = unitLabel(line.base_unit);
          const goodNum = Number(row.sellableBaseQty || 0);
          const dmgNum = Number(row.damagedBaseQty || 0);
          const sum = (Number.isFinite(goodNum) ? Math.trunc(goodNum) : 0) + (Number.isFinite(dmgNum) ? Math.trunc(dmgNum) : 0);
          const exceeds = sum > line.shipped_base_qty;

          return (
            <div key={line.id} className="return-line-card">
              <div>
                <div className="code"><strong>{line.sku}</strong> · {line.product_name}</div>
                <div className="secondary" style={{ fontSize: 12, marginTop: 4 }}>
                  Đã xuất: <strong>{qty(line.shipped_base_qty)} {base}</strong>
                </div>
                <div className="code secondary" style={{ fontSize: 11, marginTop: 2 }}>
                  Dòng xuất: {line.id}
                </div>
              </div>

              <div className="field">
                <label htmlFor={`ret-sellable-${line.id}`}>Hàng tốt nhập lại ({line.sku})</label>
                <input
                  id={`ret-sellable-${line.id}`}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="0"
                  value={row.sellableBaseQty}
                  onChange={e => updateRow(line.id, { sellableBaseQty: e.currentTarget.value })}
                  aria-describedby={`ret-meta-${index}`}
                />
              </div>

              <div className="field">
                <label htmlFor={`ret-damaged-${line.id}`}>Hàng hoàn hỏng ({line.sku})</label>
                <input
                  id={`ret-damaged-${line.id}`}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="0"
                  value={row.damagedBaseQty}
                  onChange={e => updateRow(line.id, { damagedBaseQty: e.currentTarget.value })}
                  aria-describedby={`ret-meta-${index}`}
                />
              </div>

              <div className="field">
                <label htmlFor={`ret-reason-${line.id}`}>Lý do trả ({line.sku})</label>
                <input
                  id={`ret-reason-${line.id}`}
                  placeholder="Ví dụ: Móp vỏ / khách đổi ý"
                  value={row.reason}
                  onChange={e => updateRow(line.id, { reason: e.currentTarget.value })}
                  maxLength={200}
                />
              </div>

              <div id={`ret-meta-${index}`} className="line-meta">
                <span>
                  Tổng thực nhận:{' '}
                  <strong className={exceeds ? 'warning-text' : sum > 0 ? 'positive' : ''}>
                    {qty(sum)} / {qty(line.shipped_base_qty)} {base}
                  </strong>
                </span>
                {exceeds && (
                  <span className="warning-text">
                    Vượt quá lượng đã xuất ({qty(line.shipped_base_qty)} {base})
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <RotateCcw size={16} aria-hidden="true" />
          {pending ? 'Đang ghi nhận...' : 'Ghi nhận trả hàng'}
        </button>
      </div>
    </form>
  );
}

export function WriteOffReturnDamagedForm({ returnId }: { returnId: string }) {
  const [state, action, pending] = useActionState(writeOffSalesReturnDamagedAction, null);
  const [note, setNote] = useState('');
  return (
    <form action={action} style={{ display: 'grid', gap: 12 }}>
      <DatasetEpochInput />
      <input type="hidden" name="returnId" value={returnId} />
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể tất toán khu hoàn</strong><span>{state.message}</span></div>
        </div>
      )}
      <div className="field">
        <label htmlFor="ret-wo-note">Ghi chú duyệt hủy hàng hoàn hỏng (tùy chọn)</label>
        <input
          id="ret-wo-note"
          name="note"
          value={note}
          onChange={e => setNote(e.currentTarget.value)}
          placeholder="Ví dụ: Duyệt tiêu hủy hàng hỏng theo biên bản kiểm"
          maxLength={200}
        />
      </div>
      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <CheckCircle2 size={16} aria-hidden="true" />
          {pending ? 'Đang tất toán...' : 'Duyệt hủy hàng hoàn hỏng'}
        </button>
      </div>
    </form>
  );
}

export function CreateDamageForm({
  options,
  initialSku,
  submissionToken,
}: {
  options: DamageFormOption[];
  initialSku?: string;
  submissionToken: string;
}) {
  const defaultProduct = useMemo(() => {
    if (initialSku) {
      const match = options.find(o => o.sku.toLowerCase() === initialSku.toLowerCase());
      if (match) return match.id;
    }
    return options[0]?.id ?? '';
  }, [options, initialSku]);

  const [state, action, pending] = useActionState(createDamageRecordAction, null);
  const [productId, setProductId] = useState(defaultProduct);
  const [qtyBase, setQtyBase] = useState('');
  const [reason, setReason] = useState('');

  const selected = options.find(o => o.id === productId);
  const base = selected ? unitLabel(selected.base_unit) : '';
  const parsedQty = Number(qtyBase || 0);
  const newQ = selected ? selected.quarantine + (Number.isFinite(parsedQty) ? Math.trunc(parsedQty) : 0) : 0;
  const estRelease = selected ? Math.max(0, selected.reserved + newQ - selected.on_hand) : 0;

  return (
    <form action={action} style={{ display: 'grid', gap: 14 }}>
      <DatasetEpochInput />
      <input type="hidden" name="idempotencyKey" value={submissionToken} />
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể cách ly hàng hỏng</strong><span>{state.message}</span></div>
        </div>
      )}

      <div className="form-grid">
        <div className="field field-full">
          <label htmlFor="dmg-product">SKU phát hiện hỏng trong kho</label>
          <select
            id="dmg-product"
            name="productId"
            value={productId}
            onChange={e => setProductId(e.currentTarget.value)}
            required
          >
            {options.map(opt => (
              <option key={opt.id} value={opt.id}>
                {opt.sku} · {opt.name} (Chưa cách ly H−Q: {qty(opt.max_quarantine)} {unitLabel(opt.base_unit)}, Đang giữ R: {qty(opt.reserved)})
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="dmg-qty">Số lượng hỏng ({base || 'đơn vị cơ sở'})</label>
          <input
            id="dmg-qty"
            name="qtyBase"
            type="number"
            min={1}
            step={1}
            placeholder="0"
            value={qtyBase}
            onChange={e => setQtyBase(e.currentTarget.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="dmg-reason">Lý do hỏng / cách ly</label>
          <input
            id="dmg-reason"
            name="reason"
            value={reason}
            onChange={e => setReason(e.currentTarget.value)}
            placeholder="Ví dụ: Vỡ thùng / ẩm mốc / hết hạn"
            maxLength={250}
            required
          />
        </div>
      </div>

      {selected && (
        <div className="banner banner-warn" role="status">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Tình trạng kho hiện tại của {selected.sku}</strong>
            <span>
              Tồn vật lý H = {qty(selected.on_hand)} {base}, Cách ly Q = {qty(selected.quarantine)} {base},
              Đã giữ R = {qty(selected.reserved)} {base}, Khả dụng V = {qty(selected.available)} {base}.
              Tối đa có thể cách ly thêm: <strong>{qty(selected.max_quarantine)} {base}</strong>.
              {parsedQty > 0 && estRelease > 0 && (
                <> Dự kiến cần nhả giữ tối thiểu <strong>{qty(estRelease)} {base}</strong> từ các đơn xác nhận muộn hơn.</>
              )}
            </span>
          </div>
        </div>
      )}

      <div>
        <button type="submit" className="btn btn-primary" disabled={pending || !productId}>
          <ShieldAlert size={16} aria-hidden="true" />
          {pending ? 'Đang ghi nhận...' : 'Ghi nhận cách ly hàng hỏng'}
        </button>
      </div>
    </form>
  );
}

export function WriteOffDamageButton({ damageId }: { damageId: string }) {
  const [state, action, pending] = useActionState(writeOffDamageRecordAction, null);
  const [resolutionNote, setResolutionNote] = useState('');
  return (
    <form action={action} style={{ display: 'grid', gap: 12 }}>
      <DatasetEpochInput />
      <input type="hidden" name="damageId" value={damageId} />
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Không thể duyệt hủy</strong><span>{state.message}</span></div>
        </div>
      )}
      <div className="field">
        <label htmlFor="dmg-wo-note">Ghi chú duyệt hủy (tùy chọn)</label>
        <input
          id="dmg-wo-note"
          name="resolutionNote"
          value={resolutionNote}
          onChange={e => setResolutionNote(e.currentTarget.value)}
          placeholder="Ví dụ: Đã kiểm tra và duyệt tiêu hủy hàng hỏng"
          maxLength={200}
        />
      </div>
      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <CheckCircle2 size={16} aria-hidden="true" />
          {pending ? 'Đang duyệt hủy...' : 'Duyệt hủy hàng hỏng'}
        </button>
      </div>
    </form>
  );
}

export function ReplenishOrderButton({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState(replenishOrderAction, null);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {state && !state.ok && (
        <div className="banner banner-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div><strong>Chưa thể giữ bù tồn</strong><span>{state.message}</span></div>
        </div>
      )}
      <form action={action}>
        <DatasetEpochInput />
        <input type="hidden" name="orderId" value={orderId} />
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <PackageCheck size={16} aria-hidden="true" />
          {pending ? 'Đang giữ bù...' : 'Giữ bù tồn cho đơn'}
        </button>
      </form>
    </div>
  );
}
