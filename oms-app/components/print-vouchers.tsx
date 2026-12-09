import { channelLabel, currency, dateTime, invoiceLabels, orderLabels, poStatusLabel, qty, unitLabel } from '@/lib/format';

export type InvoiceVoucherProps = {
  invoice_code: string;
  status: string;
  total_amount: string;
  issued_at: Date;
  voided_at: Date | null;
  order_code: string;
  order_status: string;
  order_created_at: Date;
  channel: string;
  external_order_ref: string | null;
  customer_name: string;
  customer_phone: string | null;
  ship_to_address: string;
  bill_to_address: string;
  shipment_code: string | null;
  lines: Array<{
    id: string;
    sku: string;
    product_name: string;
    base_unit: string;
    unit_name: string;
    base_qty_per_unit_snapshot: number;
    input_qty: number;
    base_qty: number;
    price_per_input_unit: string;
  }>;
};

export function InvoicePrintVoucher({ invoice }: { invoice: InvoiceVoucherProps }) {
  const isVoid = invoice.status === 'VOID';
  const channelBadge =
    invoice.channel === 'ECOMMERCE' ? 'ECOMMERCE MARKETPLACE' : 'WHOLESALE INVOICE';

  return (
    <article className="voucher-paper" aria-label={`Bản in hóa đơn ${invoice.invoice_code}`}>
      <header className="voucher-head">
        <div>
          <p className="voucher-kicker">CHỨNG TỪ BÁN HÀNG · INVOICE</p>
          <h2 className="voucher-brand">G-CHOICE BY LNS CORPORATION</h2>
          <p className="voucher-sub">OMS SDL · Trung tâm điều phối đơn hàng &amp; kho vận</p>
        </div>
        <div className="voucher-head-right">
          <span className="voucher-channel-badge">{channelBadge}</span>
          {isVoid && <span className="voucher-void-stamp">VOID / ĐÃ HỦY</span>}
        </div>
      </header>

      <dl className="voucher-meta-grid">
        <div>
          <dt>Invoice #</dt>
          <dd className="code">{invoice.invoice_code}</dd>
        </div>
        <div>
          <dt>Order #</dt>
          <dd className="code">
            {invoice.order_code}
            {invoice.external_order_ref ? ` (${invoice.external_order_ref})` : ''}
          </dd>
        </div>
        <div>
          <dt>Order Date</dt>
          <dd>{dateTime(invoice.order_created_at)}</dd>
        </div>
        <div>
          <dt>Issue Date / Status</dt>
          <dd>
            {dateTime(invoice.issued_at)} · {invoiceLabels[invoice.status] ?? invoice.status}
            {invoice.voided_at ? ` (Hủy: ${dateTime(invoice.voided_at)})` : ''}
          </dd>
        </div>
      </dl>

      <div className="voucher-addresses">
        <div>
          <h3>From</h3>
          <p><strong>G-CHOICE BY LNS CORPORATION</strong></p>
          <p>OMS SDL Warehouse &amp; Fulfillment</p>
          <p>Kênh: {channelLabel(invoice.channel)}</p>
        </div>
        <div>
          <h3>Ship to</h3>
          <p><strong>{invoice.customer_name}</strong></p>
          <p>{invoice.ship_to_address}</p>
          {invoice.shipment_code && <p className="code">Phiếu xuất: {invoice.shipment_code}</p>}
        </div>
        <div>
          <h3>Bill to</h3>
          <p><strong>{invoice.customer_name}</strong></p>
          <p>{invoice.bill_to_address}</p>
          {invoice.customer_phone && <p>Tel: {invoice.customer_phone}</p>}
        </div>
      </div>

      <div className="voucher-table-scroll">
        <table className="voucher-table">
          <thead>
            <tr>
              <th scope="col">STT</th>
              <th scope="col">QTY</th>
              <th scope="col">Item Number</th>
              <th scope="col">Description</th>
              <th scope="col" className="num-col">Đơn giá</th>
              <th scope="col" className="num-col">Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => {
              const subtotal = Number(line.price_per_input_unit) * line.input_qty;
              return (
                <tr key={line.id}>
                  <td>{index + 1}</td>
                  <td>
                    <strong>{qty(line.input_qty)}</strong> {line.unit_name}
                    <small className="voucher-cell-sub">
                      {qty(line.base_qty)} {unitLabel(line.base_unit)}
                    </small>
                  </td>
                  <td className="code">{line.sku}</td>
                  <td>
                    <strong>{line.product_name}</strong>
                    <small className="voucher-cell-sub">
                      1 {line.unit_name} = {qty(line.base_qty_per_unit_snapshot)} {unitLabel(line.base_unit)}
                    </small>
                  </td>
                  <td className="num-col">{currency(line.price_per_input_unit)}</td>
                  <td className="num-col"><strong>{currency(subtotal)}</strong></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="voucher-total">
        <span>Trạng thái đơn: {orderLabels[invoice.order_status] ?? invoice.order_status}</span>
        <div>
          <span>TỔNG CỘNG (TOTAL)</span>
          <strong>{currency(invoice.total_amount)}</strong>
        </div>
      </div>

      <footer className="voucher-foot">
        <p>Chứng từ được xuất tự động từ hệ thống OMS SDL. Giá và quy cách chốt tại thời điểm xác nhận đơn.</p>
      </footer>
    </article>
  );
}

export type WarehouseSlipLine = {
  id: string;
  sku: string;
  name: string;
  unitName: string;
  baseUnit: string;
  baseQtyPerUnit: number;
  inputQty: number;
  baseQty: number;
};

export type WarehouseSlipVoucherProps = {
  mode: 'IN' | 'OUT';
  documentCode: string;
  documentDate: Date;
  approvedByName: string | null;
  actorName: string;
  sourceRefCode: string;
  sourceStatusLabel: string;
  partnerLabel: string;
  partnerName: string;
  extraMeta?: Array<{ label: string; value: string }>;
  note?: string | null;
  lines: WarehouseSlipLine[];
};

export function WarehouseSlipVoucher({ slip }: { slip: WarehouseSlipVoucherProps }) {
  const isInbound = slip.mode === 'IN';
  const totalInput = slip.lines.reduce((acc, l) => acc + l.inputQty, 0);
  const totalBase = slip.lines.reduce((acc, l) => acc + l.baseQty, 0);

  return (
    <article className="voucher-paper voucher-paper-warehouse" aria-label={`Bản in phiếu ${slip.documentCode}`}>
      <header className="voucher-head">
        <div>
          <p className="voucher-kicker">G-CHOICE BY LNS CORPORATION · OMS SDL</p>
          <h2 className="voucher-brand">
            {isInbound ? 'INVENTORY IN MONITOR — PHIẾU NHẬP KHO' : 'INVENTORY OUT MONITOR — PHIẾU XUẤT KHO'}
          </h2>
          <p className="voucher-sub">Chứng từ kiểm soát nhập / xuất thực tế tại kho (không hiển thị đơn giá)</p>
        </div>
        <div className="voucher-head-right">
          <span className="voucher-channel-badge code">{slip.documentCode}</span>
        </div>
      </header>

      <dl className="voucher-meta-grid">
        <div>
          <dt>APPROVED BY</dt>
          <dd>{slip.approvedByName ?? 'Chưa ghi nhận'}</dd>
        </div>
        <div>
          <dt>DATE</dt>
          <dd>{dateTime(slip.documentDate)}</dd>
        </div>
        <div>
          <dt>{isInbound ? 'PO SOURCE' : 'ORDER SOURCE'}</dt>
          <dd>
            <span className="code">{slip.sourceRefCode}</span> · {slip.sourceStatusLabel}
          </dd>
        </div>
        <div>
          <dt>{slip.partnerLabel}</dt>
          <dd>{slip.partnerName}</dd>
        </div>
        <div>
          <dt>{isInbound ? 'NHẬN KHO (WAREHOUSE)' : 'BÀN GIAO (DISPATCHED BY)'}</dt>
          <dd>{slip.actorName}</dd>
        </div>
        {slip.extraMeta?.map(item => (
          <div key={item.label}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>

      {slip.note && (
        <p className="voucher-note"><strong>Ghi chú:</strong> {slip.note}</p>
      )}

      <div className="voucher-table-scroll">
        <table className="voucher-table">
          <thead>
            <tr>
              <th scope="col">NO.</th>
              <th scope="col">SKU</th>
              <th scope="col">DESCRIPTION OF GOODS</th>
              <th scope="col">SPECIFICATION (UNIT / CARTON)</th>
              <th scope="col" className="num-col">{isInbound ? 'IN (ĐVT CHỨNG TỪ)' : 'OUT (ĐVT CHỨNG TỪ)'}</th>
              <th scope="col" className="num-col">{isInbound ? 'IN (CƠ SỞ)' : 'OUT (CƠ SỞ)'}</th>
            </tr>
          </thead>
          <tbody>
            {slip.lines.map((line, idx) => (
              <tr key={line.id}>
                <td>{idx + 1}</td>
                <td className="code">{line.sku}</td>
                <td><strong>{line.name}</strong></td>
                <td>
                  {line.unitName} · 1 {line.unitName} = {qty(line.baseQtyPerUnit)} {unitLabel(line.baseUnit)}
                </td>
                <td className="num-col">
                  <strong>{qty(line.inputQty)}</strong> {line.unitName}
                </td>
                <td className="num-col">
                  <strong>{qty(line.baseQty)}</strong> {unitLabel(line.baseUnit)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="voucher-foot-row">
              <th scope="row" colSpan={4}>TOTAL ({slip.lines.length} dòng)</th>
              <td className="num-col"><strong>{qty(totalInput)}</strong></td>
              <td className="num-col"><strong>{qty(totalBase)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="voucher-signatures">
        <div>
          <strong>Thủ kho lập phiếu</strong>
          <span>(Ký, ghi rõ họ tên)</span>
          <em>{slip.actorName}</em>
        </div>
        <div>
          <strong>{isInbound ? 'Người giao hàng' : 'Đơn vị vận chuyển'}</strong>
          <span>(Ký, ghi rõ họ tên)</span>
          <em>&nbsp;</em>
        </div>
        <div>
          <strong>Phê duyệt (Approved By)</strong>
          <span>(Ký, ghi rõ họ tên)</span>
          <em>{slip.approvedByName ?? ' '}</em>
        </div>
      </div>
    </article>
  );
}
