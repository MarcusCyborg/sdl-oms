import Link from 'next/link';
import { Info, TriangleAlert } from 'lucide-react';
import { PurchaseOrderForm } from '@/components/purchase-form';
import { PageHead, Panel, Status } from '@/components/ui';
import {
  getPurchaseOrderFormOptions,
  listReorderAlerts,
  listReservationBlockedOrders,
  listShortageDrafts,
} from '@/lib/data';
import { orderLabels, orderUrl, poListUrl, qty, skuUrl, unitLabel } from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function CreatePurchaseOrderPage({
  searchParams,
}: {
  searchParams: Promise<{
    sku?: string | string[];
    order?: string | string[];
    reason?: string | string[];
    line?: string | string[];
  }>;
}) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const preselectedSku = typeof params.sku === 'string' ? params.sku.trim() : undefined;
  const preselectedOrder = typeof params.order === 'string' ? params.order.trim() : undefined;
  const reasonHint = typeof params.reason === 'string' ? params.reason.trim().toLowerCase() : undefined;
  const hasLineParam = typeof params.line === 'string' || Array.isArray(params.line);
  const preselectedLine = typeof params.line === 'string' ? params.line.trim() : undefined;

  if (role !== 'WAREHOUSE') {
    return (
      <>
        <PageHead title="Tạo đề nghị mua (PO)" description="Lập đơn mua bổ sung gửi Quản lý duyệt." back={{ href: poListUrl, label: 'Đơn mua' }} />
        <div className="banner banner-warn" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Chỉ vai trò Warehouse Staff mới được lập đề nghị mua (PO)</strong>
            <span>Hãy chuyển vai trò demo sang Warehouse Staff ở thanh trên cùng hoặc <Link href={poListUrl} className="text-link">quay lại danh sách</Link>.</span>
          </div>
        </div>
      </>
    );
  }

  const [{ suppliers, units }, reorderAlerts, shortageDrafts, blockedOrders] = await Promise.all([
    getPurchaseOrderFormOptions(),
    listReorderAlerts(),
    listShortageDrafts(),
    listReservationBlockedOrders(),
  ]);

  const skuStatsMap = new Map(
    units.map(u => [
      u.sku.toLowerCase(),
      {
        on_hand: u.on_hand,
        quarantine: u.quarantine,
        available: u.available,
        incoming: u.incoming,
        reorder_point: u.reorder_point,
      },
    ]),
  );

  const preselectedSkuPurchasable = preselectedSku
    ? units.some(u => u.sku.toLowerCase() === preselectedSku.toLowerCase())
    : false;

  let preselectedReason = '';
  let contextBanner: {
    variant: 'warn' | 'info';
    title: string;
    text: string;
    extra?: string;
    orderCode?: string;
  } | null = null;

  if (preselectedSku && !preselectedSkuPurchasable) {
    contextBanner = {
      variant: 'warn',
      title: `SKU ${preselectedSku} không còn quy cách được phép mua`,
      text: `SKU ${preselectedSku}${preselectedOrder ? ` (liên quan đơn ${preselectedOrder})` : ''} hiện đã ngừng hoạt động hoặc không còn quy cách mua hợp lệ. Hệ thống không tự chọn SKU khác và không điền lý do cho ${preselectedSku}; Kho hãy chủ động chọn một sản phẩm hợp lệ bên dưới trước khi lưu nháp hoặc trình duyệt.`,
    };
  } else if (reasonHint === 'reservation-shortage') {
    const matchingBlocked =
      preselectedOrder && preselectedSku
        ? blockedOrders.filter(
            b =>
              b.order_code.toLowerCase() === preselectedOrder.toLowerCase() &&
              b.sku.toLowerCase() === preselectedSku.toLowerCase() &&
              (!hasLineParam || (Boolean(preselectedLine) && b.sales_order_item_id.toLowerCase() === preselectedLine!.toLowerCase())),
          )
        : [];

    if (matchingBlocked.length > 0) {
      const first = matchingBlocked[0];
      const totalShortage = matchingBlocked.reduce((sum, item) => sum + item.shortage_qty, 0);
      const unit = unitLabel(first.base_unit);
      const statusText = first.order_status === 'PACKING' ? 'đang soạn' : 'đã xác nhận';
      const stats = skuStatsMap.get(first.sku.toLowerCase());
      const reorderMatch = reorderAlerts.find(a => a.sku.toLowerCase() === first.sku.toLowerCase());

      preselectedReason = `Giữ bù cho ${first.order_code} ${statusText}: ${first.sku} thiếu giữ ${qty(totalShortage)} ${unit}`;

      let extra: string | undefined;
      if (reorderMatch) {
        const net = reorderMatch.on_hand - reorderMatch.quarantine;
        extra = `Thông tin kèm theo: ${first.sku} đồng thời dưới ngưỡng nhập (H − Q = ${qty(net)} < ngưỡng ${qty(reorderMatch.reorder_point)} ${unit}).`;
      }

      contextBanner = {
        variant: 'info',
        title: `Nguồn đề nghị: Giữ bù cho ${first.order_code} (${orderLabels[first.order_status] ?? first.order_status})`,
        text: `${first.sku} hiện thiếu giữ ${qty(totalShortage)} ${unit}. Khả dụng hiện tại V = ${qty(first.available_now)} ${unit}, đang về ${stats ? `${qty(stats.incoming)} ${unit}` : '—'}. Kho tự quyết định quy cách và số lượng đặt; nhận hàng xong cần mở lại đơn để bấm giữ bù.`,
        extra,
        orderCode: first.order_code,
      };
    } else {
      contextBanner = {
        variant: 'warn',
        title: 'Ngữ cảnh thiếu giữ không còn khớp',
        text: `Đường dẫn${preselectedOrder ? ` cho đơn ${preselectedOrder}` : ''}${preselectedSku ? ` (${preselectedSku})` : ''} không còn khớp dòng đơn Confirmed/Packing đang thiếu giữ hiện tại. Kho vẫn có thể lập PO thủ công bên dưới.`,
      };
    }
  } else if (reasonHint === 'shortage' || (preselectedOrder && !reasonHint)) {
    if (preselectedOrder && preselectedSku) {
      const draftMatch = shortageDrafts.find(
        d => d.order_code.toLowerCase() === preselectedOrder.toLowerCase() && d.sku.toLowerCase() === preselectedSku.toLowerCase(),
      );
      if (draftMatch) {
        const unit = unitLabel(draftMatch.base_unit);
        preselectedReason = `Bù đơn nháp thiếu ${draftMatch.order_code}${draftMatch.external_order_ref ? ` (${draftMatch.external_order_ref})` : ''}: ${draftMatch.sku} thiếu ${qty(draftMatch.shortage)} ${unit}`;
        contextBanner = {
          variant: 'info',
          title: `Nguồn đề nghị: Đơn nháp thiếu hàng ${draftMatch.order_code}`,
          text: `${draftMatch.sku} đang thiếu ${qty(draftMatch.shortage)} ${unit} (H − Q = ${qty(draftMatch.on_hand - draftMatch.quarantine)}, khả dụng V = ${qty(draftMatch.available)}, đang về ${qty(draftMatch.incoming)} ${unit}) để Sales có thể xác nhận toàn đơn sau khi nhập.`,
          orderCode: draftMatch.order_code,
        };
      } else {
        contextBanner = {
          variant: 'warn',
          title: 'Ngữ cảnh đơn nháp thiếu hàng không còn khớp',
          text: `Đơn ${preselectedOrder} (${preselectedSku}) hiện không còn là đơn nháp thiếu hàng. Kho vẫn có thể lập PO thủ công bên dưới.`,
        };
      }
    } else if (preselectedSku) {
      contextBanner = {
        variant: 'warn',
        title: 'Đường dẫn cũ không kèm mã đơn bán',
        text: `Đường dẫn chỉ có mã SKU ${preselectedSku} nên không xác định được nguồn là đơn nháp thiếu hàng hay đơn đang soạn thiếu giữ. Hệ thống giữ sẵn ${preselectedSku} nhưng không tự gán lý do; Kho kiểm tra cơ sở bên dưới và lập PO thủ công.`,
      };
    }
  } else if (reasonHint === 'reorder') {
    const reorderMatch = preselectedSku
      ? reorderAlerts.find(a => a.sku.toLowerCase() === preselectedSku.toLowerCase())
      : undefined;
    if (reorderMatch) {
      const net = reorderMatch.on_hand - reorderMatch.quarantine;
      const unit = unitLabel(reorderMatch.base_unit);
      preselectedReason = `Dưới ngưỡng nhập ${reorderMatch.sku}: H − Q = ${net} < ngưỡng ${reorderMatch.reorder_point} ${unit}`;
      contextBanner = {
        variant: 'info',
        title: `Nguồn đề nghị: Cảnh báo dưới ngưỡng ${reorderMatch.sku}`,
        text: `H − Q hiện tại là ${qty(net)} ${unit}, thấp hơn ngưỡng nhập ${qty(reorderMatch.reorder_point)} ${unit} (đang về ${qty(reorderMatch.incoming)} ${unit}).`,
      };
    } else if (preselectedSku) {
      contextBanner = {
        variant: 'warn',
        title: 'SKU không còn dưới ngưỡng nhập',
        text: `${preselectedSku} hiện không còn nằm trong cảnh báo H − Q < ngưỡng. Kho vẫn có thể lập PO thủ công bên dưới.`,
      };
    }
  } else if (preselectedSku) {
    const reorderMatch = reorderAlerts.find(a => a.sku.toLowerCase() === preselectedSku.toLowerCase());
    if (reorderMatch) {
      const net = reorderMatch.on_hand - reorderMatch.quarantine;
      preselectedReason = `Dưới ngưỡng nhập ${reorderMatch.sku}: H − Q = ${net} < ngưỡng ${reorderMatch.reorder_point} ${unitLabel(reorderMatch.base_unit)}`;
    }
  }

  return (
    <>
      <PageHead
        title="Tạo đề nghị mua (PO)"
        description="Xem H − Q, lượng đang về và nhu cầu đơn thiếu để chọn nhà cung cấp, quy cách và số lượng đặt."
        back={{ href: poListUrl, label: 'Đơn mua' }}
      />

      <div className="detail-stack">
        {contextBanner && (
          <div className="banner banner-warn" role="status">
            {contextBanner.variant === 'warn' ? (
              <TriangleAlert size={18} aria-hidden="true" />
            ) : (
              <Info size={18} aria-hidden="true" />
            )}
            <div>
              <strong>{contextBanner.title}</strong>
              <span>
                {contextBanner.text}
                {contextBanner.orderCode && (
                  <>
                    {' '}
                    <Link href={orderUrl(contextBanner.orderCode)} className="text-link code">
                      Xem {contextBanner.orderCode}
                    </Link>
                  </>
                )}
              </span>
              {contextBanner.extra && <span>{contextBanner.extra}</span>}
            </div>
          </div>
        )}

        {(reorderAlerts.length > 0 || shortageDrafts.length > 0 || blockedOrders.length > 0) && (
          <Panel
            title="Cơ sở đề nghị mua hiện tại"
            intro="Số liệu thực tế để Kho quyết định số lượng đặt thêm (đang về chưa tính vào tồn khả dụng)."
          >
            <table className="data-table stack-table">
              <thead>
                <tr>
                  <th scope="col">SKU</th>
                  <th scope="col">Lý do</th>
                  <th scope="col">H − Q</th>
                  <th scope="col">Ngưỡng / Thiếu</th>
                  <th scope="col">Đang về</th>
                </tr>
              </thead>
              <tbody>
                {blockedOrders.map(row => {
                  const unit = unitLabel(row.base_unit);
                  const stats = skuStatsMap.get(row.sku.toLowerCase());
                  return (
                    <tr key={`blocked-${row.sales_order_item_id}`}>
                      <th scope="row">
                        <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                        <small className="cell-sub">{row.product_name}</small>
                        {!stats && <small className="cell-sub warning-text">Không còn quy cách mua</small>}
                      </th>
                      <td data-label="Lý do">
                        Thiếu giữ đơn <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                        <small className="cell-sub code">Dòng: {row.sales_order_item_id}</small>
                      </td>
                      <td data-label="H − Q">
                        {stats ? `${qty(stats.on_hand - stats.quarantine)} ${unit}` : <span className="secondary">—</span>}
                      </td>
                      <td data-label="Ngưỡng / Thiếu"><Status variant="warn">Thiếu giữ {qty(row.shortage_qty)} {unit}</Status></td>
                      <td data-label="Đang về">
                        {stats ? `${qty(stats.incoming)} ${unit}` : <span className="secondary">—</span>}
                      </td>
                    </tr>
                  );
                })}
                {reorderAlerts.map(item => {
                  const unit = unitLabel(item.base_unit);
                  return (
                    <tr key={`alert-${item.sku}`}>
                      <th scope="row">
                        <Link href={skuUrl(item.sku)} className="text-link code">{item.sku}</Link>
                        <small className="cell-sub">{item.name}</small>
                      </th>
                      <td data-label="Lý do"><Status variant="warn">Dưới ngưỡng nhập</Status></td>
                      <td data-label="H − Q"><strong>{qty(item.on_hand - item.quarantine)} {unit}</strong></td>
                      <td data-label="Ngưỡng / Thiếu">Ngưỡng {qty(item.reorder_point)} {unit}</td>
                      <td data-label="Đang về">{qty(item.incoming)} {unit}</td>
                    </tr>
                  );
                })}
                {shortageDrafts.map(row => {
                  const unit = unitLabel(row.base_unit);
                  return (
                    <tr key={`short-${row.order_code}-${row.sku}`}>
                      <th scope="row">
                        <Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link>
                        <small className="cell-sub">{row.product_name}</small>
                      </th>
                      <td data-label="Lý do">
                        Đơn nháp thiếu <Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link>
                        {row.external_order_ref ? ` (${row.external_order_ref})` : ''}
                      </td>
                      <td data-label="H − Q">{qty(row.on_hand - row.quarantine)} {unit}</td>
                      <td data-label="Ngưỡng / Thiếu"><Status variant="warn">Thiếu {qty(row.shortage)} {unit}</Status></td>
                      <td data-label="Đang về">{qty(row.incoming)} {unit}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        )}

        <Panel title="Thông tin đề nghị mua" intro="Lưu PO Draft để chỉnh sửa sau, hoặc lưu và trình Quản lý duyệt ngay.">
          <PurchaseOrderForm
            suppliers={suppliers}
            units={units}
            preselectedSku={preselectedSku}
            preselectedReason={preselectedReason}
          />
        </Panel>
      </div>
    </>
  );
}
