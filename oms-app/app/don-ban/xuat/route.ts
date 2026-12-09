import { type NextRequest } from 'next/server';
import { getSalesOrdersExportData } from '@/lib/export/queries';
import { createXlsxResponse, type XlsxColumn } from '@/lib/export/xlsx';
import { channelLabel, dateTime, invoiceLabels, orderLabels, unitLabel } from '@/lib/format';
import { toVnDateString } from '@/lib/reporting/period';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

function marketplaceStatusGroup(status: string): string {
  if (status === 'DRAFT') return 'Draft (Chờ xác nhận)';
  if (status === 'CONFIRMED' || status === 'PACKING') return 'Unshipped (Chờ/Đang soạn)';
  if (status === 'SHIPPED' || status === 'COMPLETED') return 'Shipped (Đã giao/xuất)';
  if (status === 'CANCELLED') return 'Canceled (Đã hủy)';
  if (status === 'RETURNED') return 'Returned (Đã trả)';
  return status;
}

export async function GET(request: NextRequest) {
  const role = await getRole();
  const sp = request.nextUrl.searchParams;
  const tab = sp.get('tab');
  const queue = sp.get('queue');
  const q = sp.get('q');
  const channel = sp.get('channel');

  const data = await getSalesOrdersExportData({ role, tab, queue, q, channel });
  const includeFinancials = !data.hideMoney;
  const dateStamp = toVnDateString(data.readAt);

  const filterParts: string[] = [];
  if (data.filters.activeQueue) filterParts.push(`Hàng đợi: ${data.filters.activeQueue}`);
  else if (data.filters.tab && data.filters.tab !== 'all') filterParts.push(`Nhóm: ${data.filters.tab}`);
  if (data.filters.channel) filterParts.push(`Kênh: ${channelLabel(data.filters.channel)}`);
  if (data.filters.q) filterParts.push(`Tìm: "${data.filters.q}"`);
  const filterDesc = filterParts.length > 0 ? filterParts.join(' · ') : 'Tất cả đơn phù hợp quyền xem';

  const orderColumns: XlsxColumn[] = [
    { header: 'Mã đơn OMS', width: 16, type: 'text' },
    { header: 'Kênh bán', width: 12, type: 'text' },
    { header: 'Mã đơn sàn (Order#)', width: 22, type: 'text' },
    { header: 'Khách hàng (Customer)', width: 24, type: 'text' },
    { header: 'Trạng thái OMS', width: 16, type: 'text' },
    { header: 'Nhóm trạng thái sàn', width: 22, type: 'text' },
    { header: 'Cảnh báo tồn / giữ', width: 24, type: 'text' },
    { header: 'Số dòng SKU', width: 12, type: 'number' },
    { header: 'Tổng SL cơ sở', width: 14, type: 'number' },
    ...(includeFinancials
      ? [
          { header: 'Tổng tiền (VND)', width: 18, type: 'currency' } as XlsxColumn,
          { header: 'Mã Invoice', width: 16, type: 'text' } as XlsxColumn,
          { header: 'Trạng thái Invoice', width: 18, type: 'text' } as XlsxColumn,
        ]
      : []),
    { header: 'Phiếu xuất kho', width: 16, type: 'text' },
    { header: 'Vận chuyển (Carrier)', width: 20, type: 'text' },
    { header: 'Mã vận đơn (Tracking)', width: 20, type: 'text' },
    { header: 'Địa chỉ giao (Ship to)', width: 32, type: 'text' },
    { header: 'Thời điểm tạo', width: 20, type: 'text' },
    { header: 'Thời điểm xuất kho', width: 20, type: 'text' },
  ];

  let totalOrdersAmount = 0;
  let totalOrdersBaseQty = 0;

  const orderRows = data.orders.map(o => {
    totalOrdersBaseQty += o.total_base_qty;
    const amt = o.total_amount !== null ? Number(o.total_amount) : 0;
    if (includeFinancials) totalOrdersAmount += amt;
    const warning =
      o.status === 'DRAFT'
        ? o.has_shortage
          ? 'Thiếu tồn khả dụng'
          : 'Đủ tồn · Sẵn sàng xác nhận'
        : (o.status === 'CONFIRMED' || o.status === 'PACKING') && o.has_reservation_shortage
          ? 'Thiếu giữ — Chặn bàn giao'
          : 'Bình thường';

    return [
      o.order_code,
      channelLabel(o.channel),
      o.external_order_ref ?? '—',
      o.customer_name,
      orderLabels[o.status] ?? o.status,
      marketplaceStatusGroup(o.status),
      warning,
      o.line_count,
      o.total_base_qty,
      ...(includeFinancials
        ? [
            o.total_amount !== null ? Number(o.total_amount) : null,
            o.invoice_code ?? '—',
            o.invoice_status ? (invoiceLabels[o.invoice_status] ?? o.invoice_status) : '—',
          ]
        : []),
      o.shipment_code ?? '—',
      o.carrier_method ?? '—',
      o.tracking_code ?? '—',
      o.ship_to_address,
      dateTime(o.created_at),
      o.dispatched_at ? dateTime(o.dispatched_at) : '—',
    ];
  });

  const orderTotalsRow = [
    'TỔNG',
    `${data.orders.length} đơn`,
    '',
    '',
    '',
    '',
    '',
    '',
    totalOrdersBaseQty,
    ...(includeFinancials ? [totalOrdersAmount, '', ''] : []),
    '',
    '',
    '',
    '',
    '',
    '',
  ];

  const lineColumns: XlsxColumn[] = [
    { header: 'Mã đơn OMS', width: 16, type: 'text' },
    { header: 'Mã đơn sàn (Order#)', width: 22, type: 'text' },
    { header: 'Kênh bán', width: 12, type: 'text' },
    { header: 'Trạng thái OMS', width: 16, type: 'text' },
    { header: 'Khách hàng', width: 24, type: 'text' },
    { header: 'Mã SKU', width: 15, type: 'text' },
    { header: 'Tên sản phẩm', width: 32, type: 'text' },
    { header: 'ĐVT đặt', width: 13, type: 'text' },
    { header: 'SL đặt (Qty)', width: 13, type: 'number' },
    { header: 'SL quy đổi cơ sở', width: 16, type: 'number' },
    { header: 'ĐVT cơ sở', width: 12, type: 'text' },
    { header: 'Đã giữ cơ sở', width: 14, type: 'number' },
    ...(includeFinancials
      ? [
          { header: 'Đơn giá (VND)', width: 18, type: 'currency' } as XlsxColumn,
          { header: 'Thành tiền (VND)', width: 18, type: 'currency' } as XlsxColumn,
        ]
      : []),
  ];

  const lineRows = data.lines.map(line => [
    line.order_code,
    line.external_order_ref ?? '—',
    channelLabel(line.channel),
    orderLabels[line.status] ?? line.status,
    line.customer_name,
    line.sku,
    line.product_name,
    line.unit_name,
    line.input_qty,
    line.base_qty,
    unitLabel(line.base_unit),
    line.reserved_base_qty,
    ...(includeFinancials
      ? [
          line.price_per_input_unit !== null ? Number(line.price_per_input_unit) : null,
          line.line_total !== null ? Number(line.line_total) : null,
        ]
      : []),
  ]);

  return createXlsxResponse(`danh-sach-don-ban-${dateStamp}.xlsx`, [
    {
      name: 'Danh_sach_don_ban',
      title: 'DANH SÁCH ĐƠN BÁN SỈ & ĐƠN SÀN TMĐT',
      subtitle: includeFinancials
        ? 'G-CHOICE BY LNS CORPORATION · OMS SDL'
        : 'G-CHOICE BY LNS CORPORATION · OMS SDL (Bản vận hành Kho — ẩn giá trị tiền tệ)',
      metaLines: [
        ['Thời điểm xuất', dateTime(data.readAt)],
        ['Người xuất file', roles[role].label],
        ['Phạm vi lọc', filterDesc],
      ],
      columns: orderColumns,
      rows: orderRows,
      totalsRow: orderTotalsRow,
    },
    {
      name: 'Chi_tiet_dong_hang',
      title: 'CHI TIẾT MẶT HÀNG THEO ĐƠN BÁN',
      subtitle: 'Từng dòng SKU quy đổi đơn vị cơ sở và trạng thái giữ tồn',
      metaLines: [
        ['Thời điểm xuất', dateTime(data.readAt)],
        ['Phạm vi lọc', filterDesc],
        ['Tổng số dòng hàng', String(data.lines.length)],
      ],
      columns: lineColumns,
      rows: lineRows,
    },
  ]);
}
