'use client';

import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useActionState, useMemo, useState } from 'react';
import { saveOrderAction } from '@/app/actions';
import { DatasetEpochInput } from '@/components/dataset-epoch-provider';
import type { CustomerOption, SellableUnitOption } from '@/lib/data';
import { currency, qty, unitLabel } from '@/lib/format';
import type { OrderChannel } from '@/lib/sales-dispatch';

type FormLine = {
  key: string;
  productUnitId: string;
  inputQty: string;
  pricePerInputUnit: string;
};

type InitialOrder = {
  id: string;
  channel: OrderChannel;
  external_order_ref: string | null;
  customer_id: string;
  ship_to_address: string;
  bill_to_address: string;
  lines: Array<{
    product_unit_id: string;
    input_qty: number;
    price_per_input_unit: string;
  }>;
};

export function OrderForm({
  customers,
  units,
  initialOrder,
  preselectedSku,
}: {
  customers: CustomerOption[];
  units: SellableUnitOption[];
  initialOrder?: InitialOrder;
  preselectedSku?: string;
}) {
  const [state, action, pending] = useActionState(saveOrderAction, null);

  const defaultCustomer = customers.find(c => c.id === initialOrder?.customer_id) ?? customers[0];
  const preferredUnit =
    (preselectedSku && units.find(u => u.sku.toLowerCase() === preselectedSku.toLowerCase())) ||
    units[0];

  const [channel, setChannel] = useState<OrderChannel>(initialOrder?.channel ?? 'WHOLESALE');
  const [externalOrderRef, setExternalOrderRef] = useState(initialOrder?.external_order_ref ?? '');
  const [customerId, setCustomerId] = useState(defaultCustomer?.id ?? '');
  const [shipTo, setShipTo] = useState(initialOrder?.ship_to_address ?? defaultCustomer?.default_ship_to ?? '');
  const [billTo, setBillTo] = useState(initialOrder?.bill_to_address ?? defaultCustomer?.default_bill_to ?? '');
  const [lines, setLines] = useState<FormLine[]>(() => {
    if (initialOrder?.lines.length) {
      return initialOrder.lines.map((line, index) => ({
        key: `line-${index}`,
        productUnitId: line.product_unit_id,
        inputQty: String(line.input_qty),
        pricePerInputUnit: String(Number(line.price_per_input_unit)),
      }));
    }
    return [
      {
        key: 'line-0',
        productUnitId: preferredUnit?.id ?? '',
        inputQty: '1',
        pricePerInputUnit: preferredUnit ? String(Number(preferredUnit.catalogue_price)) : '0',
      },
    ];
  });

  const unitMap = useMemo(() => new Map(units.map(u => [u.id, u])), [units]);

  const { orderTotal, shortageWarnings } = useMemo(() => {
    let totalCents = 0;
    const demandedByProduct = new Map<string, { sku: string; baseUnit: string; demanded: number; available: number }>();

    for (const line of lines) {
      const unit = unitMap.get(line.productUnitId);
      const q = Number(line.inputQty);
      const p = Number(line.pricePerInputUnit);
      if (!unit || !Number.isFinite(q) || q <= 0) continue;
      const priceCents = Number.isFinite(p) && p >= 0 ? Math.round(p * 100) : Math.round(Number(unit.catalogue_price) * 100);
      totalCents += priceCents * Math.trunc(q);

      const baseQty = Math.trunc(q) * unit.base_qty_per_unit;
      const prev = demandedByProduct.get(unit.product_id);
      if (prev) {
        prev.demanded += baseQty;
      } else {
        demandedByProduct.set(unit.product_id, {
          sku: unit.sku,
          baseUnit: unit.base_unit,
          demanded: baseQty,
          available: unit.available,
        });
      }
    }

    const warnings = [...demandedByProduct.values()]
      .filter(item => item.demanded > item.available)
      .map(item => ({ ...item, shortage: item.demanded - item.available }));

    return { orderTotal: totalCents / 100, shortageWarnings: warnings };
  }, [lines, unitMap]);

  const handleCustomerChange = (nextId: string) => {
    setCustomerId(nextId);
    const chosen = customers.find(c => c.id === nextId);
    if (chosen) {
      setShipTo(chosen.default_ship_to ?? '');
      setBillTo(chosen.default_bill_to ?? '');
    }
  };

  const updateLine = (key: string, patch: Partial<FormLine>) => {
    setLines(prev => prev.map(row => (row.key === key ? { ...row, ...patch } : row)));
  };

  const handleUnitChange = (key: string, nextUnitId: string) => {
    const unit = unitMap.get(nextUnitId);
    updateLine(key, {
      productUnitId: nextUnitId,
      pricePerInputUnit: unit ? String(Number(unit.catalogue_price)) : '0',
    });
  };

  const addLine = () => {
    const fallback = preferredUnit ?? units[0];
    setLines(prev => [
      ...prev,
      {
        key: `line-${Date.now()}-${prev.length}`,
        productUnitId: fallback?.id ?? '',
        inputQty: '1',
        pricePerInputUnit: fallback ? String(Number(fallback.catalogue_price)) : '0',
      },
    ]);
  };

  const removeLine = (key: string) => {
    setLines(prev => (prev.length > 1 ? prev.filter(r => r.key !== key) : prev));
  };

  const serializedLines = JSON.stringify(
    lines.map(l => ({
      productUnitId: l.productUnitId,
      inputQty: Number(l.inputQty),
      pricePerInputUnit: l.pricePerInputUnit,
    })),
  );

  if (customers.length === 0 || units.length === 0) {
    return (
      <div className="panel-body">
        <p className="secondary">Chưa đủ dữ liệu khách hàng hoặc quy cách sản phẩm để tạo đơn bán.</p>
      </div>
    );
  }

  return (
    <form action={action} className="panel-body">
      <DatasetEpochInput />
      {initialOrder && <input type="hidden" name="orderId" value={initialOrder.id} />}
      <input type="hidden" name="linesJson" value={serializedLines} />

      {state && !state.ok && state.message && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 16 }}>
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Không thể lưu đơn hàng</strong>
            <span>{state.message}</span>
          </div>
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="order-channel">Kênh bán</label>
          <select id="order-channel" name="channel" value={channel} onChange={e => setChannel(e.currentTarget.value as OrderChannel)}>
            <option value="WHOLESALE">Bán sỉ</option>
            <option value="ECOMMERCE">Đơn sàn TMĐT</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="order-customer">Khách hàng</label>
          <select id="order-customer" name="customerId" value={customerId} onChange={e => handleCustomerChange(e.currentTarget.value)}>
            {customers.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}{c.phone ? ` · ${c.phone}` : ''}
              </option>
            ))}
          </select>
        </div>

        {channel === 'ECOMMERCE' && (
          <div className="field field-full">
            <label htmlFor="external-order-ref">Mã đơn sàn tham chiếu</label>
            <input
              id="external-order-ref"
              name="externalOrderRef"
              value={externalOrderRef}
              onChange={e => setExternalOrderRef(e.currentTarget.value)}
              placeholder="Ví dụ: S-SAN hoặc mã đơn từ sàn TMĐT"
              required
            />
          </div>
        )}

        <div className="field">
          <label htmlFor="ship-to-address">Địa chỉ giao hàng</label>
          <input
            id="ship-to-address"
            name="shipToAddress"
            value={shipTo}
            onChange={e => setShipTo(e.currentTarget.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="bill-to-address">Địa chỉ xuất hóa đơn</label>
          <input
            id="bill-to-address"
            name="billToAddress"
            value={billTo}
            onChange={e => setBillTo(e.currentTarget.value)}
            required
          />
        </div>
      </div>

      <div className="line-rows">
        <div className="inline-actions" style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <strong>Dòng hàng</strong>
          <button type="button" className="btn btn-secondary" onClick={addLine}>
            <Plus size={15} aria-hidden="true" />
            Thêm dòng hàng
          </button>
        </div>

        {lines.map((line, index) => {
          const unit = unitMap.get(line.productUnitId);
          const q = Number(line.inputQty);
          const p = Number(line.pricePerInputUnit);
          const baseQty = unit && Number.isFinite(q) && q > 0 ? Math.trunc(q) * unit.base_qty_per_unit : 0;
          const subtotal = Number.isFinite(q) && q > 0 && Number.isFinite(p) && p >= 0 ? Math.trunc(q) * p : 0;
          const rowNum = index + 1;
          return (
            <div key={line.key} className="line-card">
              <div className="field">
                <label htmlFor={`unit-${line.key}`}>Sản phẩm &amp; quy cách (dòng {rowNum})</label>
                <select
                  id={`unit-${line.key}`}
                  value={line.productUnitId}
                  onChange={e => handleUnitChange(line.key, e.currentTarget.value)}
                >
                  {units.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.sku} · {u.product_name} — {u.unit_name} ({u.base_qty_per_unit} {unitLabel(u.base_unit)}) · {currency(u.catalogue_price)} · Khả dụng {qty(u.available)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`qty-${line.key}`}>Số lượng (dòng {rowNum})</label>
                <input
                  id={`qty-${line.key}`}
                  type="number"
                  min={1}
                  step={1}
                  value={line.inputQty}
                  onChange={e => updateLine(line.key, { inputQty: e.currentTarget.value })}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor={`price-${line.key}`}>Đơn giá (dòng {rowNum})</label>
                <input
                  id={`price-${line.key}`}
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.pricePerInputUnit}
                  onChange={e => updateLine(line.key, { pricePerInputUnit: e.currentTarget.value })}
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

              {unit && (
                <div className="line-meta">
                  <span>Quy đổi: <strong>{qty(baseQty)} {unitLabel(unit.base_unit)}</strong></span>
                  <span>Thành tiền: <strong>{currency(subtotal)}</strong></span>
                  <span>Khả dụng hiện tại: <strong>{qty(unit.available)} {unitLabel(unit.base_unit)}</strong></span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {shortageWarnings.length > 0 && (
        <div className="banner banner-warn" role="status" style={{ marginTop: 14 }}>
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Cảnh báo thiếu tồn khả dụng nếu xác nhận ngay</strong>
            <span>Vẫn có thể lưu Draft để Kho theo dõi và nhập bổ sung:</span>
            <ul className="banner-list">
              {shortageWarnings.map(w => (
                <li key={w.sku}>
                  <span className="code">{w.sku}</span>: cần {qty(w.demanded)} {unitLabel(w.baseUnit)}, khả dụng {qty(w.available)} → thiếu <strong>{qty(w.shortage)} {unitLabel(w.baseUnit)}</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="actions-row">
        <button type="submit" name="intent" value="draft" className="btn btn-secondary" disabled={pending}>
          {pending ? 'Đang lưu...' : initialOrder ? 'Cập nhật Draft' : 'Lưu Draft'}
        </button>
        <button type="submit" name="intent" value="confirm" className="btn btn-primary" disabled={pending}>
          {pending ? 'Đang xử lý...' : 'Lưu và xác nhận'}
        </button>
        <div className="summary-total">
          Tổng tạm tính: <strong>{currency(orderTotal)}</strong>
        </div>
      </div>
    </form>
  );
}
