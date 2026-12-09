'use client';

import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useActionState, useMemo, useState } from 'react';
import { savePurchaseOrderAction } from '@/app/actions';
import { DatasetEpochInput } from '@/components/dataset-epoch-provider';
import type { PurchaseUnitOption, SupplierOption } from '@/lib/data';
import { qty, unitLabel } from '@/lib/format';

type PoFormLine = {
  key: string;
  productUnitId: string;
  inputQty: string;
};

type InitialPo = {
  id: string;
  supplier_id: string;
  reason: string | null;
  lines: Array<{
    product_unit_id: string;
    input_qty: number;
  }>;
};

export function PurchaseOrderForm({
  suppliers,
  units,
  initialPo,
  preselectedSku,
  preselectedReason,
}: {
  suppliers: SupplierOption[];
  units: PurchaseUnitOption[];
  initialPo?: InitialPo;
  preselectedSku?: string;
  preselectedReason?: string;
}) {
  const [state, action, pending] = useActionState(savePurchaseOrderAction, null);

  const matchingPreselectedUnits = useMemo(() => {
    if (!preselectedSku) return [];
    return units.filter(u => u.sku.toLowerCase() === preselectedSku.toLowerCase());
  }, [preselectedSku, units]);
  const hasUnresolvablePreselectedSku = Boolean(!initialPo && preselectedSku && matchingPreselectedUnits.length === 0);

  const preferredUnit = useMemo(() => {
    if (preselectedSku) {
      return matchingPreselectedUnits[0];
    }
    return units[0];
  }, [matchingPreselectedUnits, preselectedSku, units]);

  const [supplierId, setSupplierId] = useState(initialPo?.supplier_id ?? suppliers[0]?.id ?? '');
  const [reason, setReason] = useState(initialPo?.reason ?? preselectedReason ?? '');
  const [lines, setLines] = useState<PoFormLine[]>(() => {
    if (initialPo?.lines.length) {
      return initialPo.lines.map((line, index) => ({
        key: `po-line-${index}`,
        productUnitId: line.product_unit_id,
        inputQty: String(line.input_qty),
      }));
    }
    return [
      {
        key: 'po-line-0',
        productUnitId: preferredUnit?.id ?? '',
        inputQty: '1',
      },
    ];
  });

  const unitMap = useMemo(() => new Map(units.map(u => [u.id, u])), [units]);
  const hasUnselectedLine = lines.some(l => !l.productUnitId || !unitMap.has(l.productUnitId));

  const updateLine = (key: string, patch: Partial<PoFormLine>) => {
    setLines(prev => prev.map(row => (row.key === key ? { ...row, ...patch } : row)));
  };

  const addLine = () => {
    const fallback = hasUnresolvablePreselectedSku ? undefined : (preferredUnit ?? units[0]);
    setLines(prev => [
      ...prev,
      {
        key: `po-line-${Date.now()}-${prev.length}`,
        productUnitId: fallback?.id ?? '',
        inputQty: '1',
      },
    ]);
  };

  const removeLine = (key: string) => {
    setLines(prev => (prev.length > 1 ? prev.filter(row => row.key !== key) : prev));
  };

  const serializedLines = JSON.stringify(
    lines.map(l => ({
      productUnitId: l.productUnitId,
      inputQty: Number(l.inputQty),
    })),
  );

  if (suppliers.length === 0 || units.length === 0) {
    return (
      <div className="panel-body">
        <p className="secondary">Chưa có nhà cung cấp hoặc quy cách sản phẩm để lập đơn mua.</p>
      </div>
    );
  }

  return (
    <form action={action} className="panel-body">
      <DatasetEpochInput />
      {initialPo && <input type="hidden" name="poId" value={initialPo.id} />}
      <input type="hidden" name="linesJson" value={serializedLines} />

      {state && !state.ok && state.message && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 16 }}>
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Không thể lưu đơn mua</strong>
            <span>{state.message}</span>
          </div>
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="po-supplier">Nhà cung cấp</label>
          <select id="po-supplier" name="supplierId" value={supplierId} onChange={e => setSupplierId(e.currentTarget.value)}>
            {suppliers.map(s => (
              <option key={s.id} value={s.id}>
                {s.name}{s.contact_info ? ` · ${s.contact_info}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="po-reason">Lý do mua hàng</label>
          <input
            id="po-reason"
            name="reason"
            value={reason}
            onChange={e => setReason(e.currentTarget.value)}
            placeholder="Ví dụ: Dưới ngưỡng nhập / Bù đơn nháp thiếu / Giữ bù đơn đang soạn"
            maxLength={200}
          />
        </div>
      </div>

      <div className="line-rows">
        <div className="inline-actions" style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <strong>Dòng đặt hàng</strong>
          <button type="button" className="btn btn-secondary" onClick={addLine}>
            <Plus size={15} aria-hidden="true" />
            Thêm dòng SKU
          </button>
        </div>

        {lines.map((line, index) => {
          const unit = unitMap.get(line.productUnitId);
          const q = Number(line.inputQty);
          const orderedBase = unit && Number.isFinite(q) && q > 0 ? Math.trunc(q) * unit.base_qty_per_unit : 0;
          const rowNum = index + 1;
          const netOnHand = unit ? unit.on_hand - unit.quarantine : 0;
          return (
            <div key={line.key} className="po-line-card">
              <div className="field">
                <label htmlFor={`po-unit-${line.key}`}>Sản phẩm &amp; quy cách (dòng {rowNum})</label>
                <select
                  id={`po-unit-${line.key}`}
                  value={line.productUnitId}
                  onChange={e => updateLine(line.key, { productUnitId: e.currentTarget.value })}
                  required
                >
                  {(!line.productUnitId || !unitMap.has(line.productUnitId)) && (
                    <option value="">— Chọn sản phẩm &amp; quy cách hợp lệ —</option>
                  )}
                  {units.map(u => {
                    const net = u.on_hand - u.quarantine;
                    return (
                      <option key={u.id} value={u.id}>
                        {u.sku} · {u.product_name} — {u.unit_name} ({u.base_qty_per_unit} {unitLabel(u.base_unit)}) · H−Q {qty(net)} · Đang về {qty(u.incoming)}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`po-qty-${line.key}`}>Số lượng đặt (dòng {rowNum})</label>
                <input
                  id={`po-qty-${line.key}`}
                  type="number"
                  min={1}
                  step={1}
                  value={line.inputQty}
                  onChange={e => updateLine(line.key, { inputQty: e.currentTarget.value })}
                  required
                />
              </div>

              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => removeLine(line.key)}
                disabled={lines.length === 1}
                aria-label={`Xóa dòng ${rowNum}`}
              >
                <Trash2 size={14} aria-hidden="true" />
                Xóa
              </button>

              {unit ? (
                <div className="line-meta">
                  <span>Quy đổi đặt: <strong>{qty(orderedBase)} {unitLabel(unit.base_unit)}</strong></span>
                  <span>Khả dụng (V): <strong>{qty(unit.available)} {unitLabel(unit.base_unit)}</strong></span>
                  <span>H − Q: <strong>{qty(netOnHand)} {unitLabel(unit.base_unit)}</strong> (ngưỡng {qty(unit.reorder_point)})</span>
                  <span>Đang về: <strong>{qty(unit.incoming)} {unitLabel(unit.base_unit)}</strong></span>
                  {unit.draft_shortage > 0 && (
                    <span className="warning-text">Draft đang thiếu: {qty(unit.draft_shortage)} {unitLabel(unit.base_unit)}</span>
                  )}
                </div>
              ) : (
                <div className="line-meta">
                  <span className="warning-text">Chưa chọn sản phẩm hợp lệ — hãy chọn một quy cách ở danh sách trên trước khi lưu nháp hoặc trình duyệt.</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="actions-row">
        <button type="submit" name="intent" value="draft" className="btn btn-secondary" disabled={pending || hasUnselectedLine}>
          {pending ? 'Đang lưu...' : initialPo ? 'Cập nhật PO Draft' : 'Lưu PO Draft'}
        </button>
        <button type="submit" name="intent" value="submit" className="btn btn-primary" disabled={pending || hasUnselectedLine}>
          {pending ? 'Đang xử lý...' : initialPo ? 'Cập nhật và trình duyệt' : 'Lưu và trình duyệt'}
        </button>
      </div>
    </form>
  );
}
