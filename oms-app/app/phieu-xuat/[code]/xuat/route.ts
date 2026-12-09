import { NextResponse, type NextRequest } from 'next/server';
import { getShipment } from '@/lib/data';
import { createXlsxResponse } from '@/lib/export/xlsx';
import { channelLabel, dateTime, orderLabels, unitLabel } from '@/lib/format';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const [role, { code }] = await Promise.all([getRole(), context.params]);
  const shipment = await getShipment(code);
  if (!shipment) {
    return new NextResponse('Không tìm thấy phiếu xuất kho.', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const rows = shipment.lines.map((line, index) => [
    index + 1,
    line.sku,
    line.product_name,
    line.unit_name,
    `1 ${line.unit_name} = ${line.base_qty_per_unit_snapshot} ${unitLabel(line.base_unit)}`,
    line.input_qty,
    line.shipped_base_qty,
    unitLabel(line.base_unit),
  ]);

  const totalInputQty = shipment.lines.reduce((acc, l) => acc + l.input_qty, 0);
  const totalBaseQty = shipment.lines.reduce((acc, l) => acc + l.shipped_base_qty, 0);

  return createXlsxResponse(`phieu-xuat-${shipment.shipment_code}.xlsx`, [
    {
      name: 'Phieu_xuat_OUT',
      title: `PHIẾU XUẤT KHO (INVENTORY OUT MONITOR) — ${shipment.shipment_code}`,
      subtitle: 'G-CHOICE BY LNS CORPORATION · OMS SDL',
      metaLines: [
        ['Approved / Order By (Người lập & xác nhận đơn)', shipment.order_created_by_name],
        ['Date (Thời điểm bàn giao)', dateTime(shipment.dispatched_at)],
        ['Đơn bán nguồn (Order #)', `${shipment.order_code} · ${orderLabels[shipment.order_status] ?? shipment.order_status}`],
        ['Kênh bán & Mã sàn', `${channelLabel(shipment.channel)}${shipment.external_order_ref ? ` · ${shipment.external_order_ref}` : ''}`],
        ['Invoice liên quan', shipment.invoice_code ?? '—'],
        ['Khách hàng & Giao đến', `${shipment.customer_name} — ${shipment.ship_to_address}`],
        ['Đơn vị vận chuyển & Tracking', `${shipment.carrier_method}${shipment.tracking_code ? ` · ${shipment.tracking_code}` : ''}`],
        ['Thủ kho bàn giao', shipment.dispatched_by_name],
        ['Người xuất file', `${roles[role].label} · ${dateTime(new Date())}`],
      ],
      columns: [
        { header: 'NO.', width: 7, type: 'number' },
        { header: 'Mã SKU', width: 16, type: 'text' },
        { header: 'Description of Goods (Tên sản phẩm)', width: 38, type: 'text' },
        { header: 'Unit (ĐVT đặt)', width: 14, type: 'text' },
        { header: 'Specification (Quy cách)', width: 24, type: 'text' },
        { header: 'OUT (SL chứng từ)', width: 16, type: 'number' },
        { header: 'OUT (SL cơ sở)', width: 16, type: 'number' },
        { header: 'ĐVT cơ sở', width: 12, type: 'text' },
      ],
      rows,
      totalsRow: [
        '',
        'TOTAL',
        `${shipment.lines.length} dòng thực xuất`,
        '',
        '',
        totalInputQty,
        totalBaseQty,
        '',
      ],
    },
  ]);
}
