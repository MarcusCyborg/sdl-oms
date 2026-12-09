import { NextResponse, type NextRequest } from 'next/server';
import { getInvoice } from '@/lib/data';
import { createXlsxResponse } from '@/lib/export/xlsx';
import { channelLabel, dateTime, invoiceLabels, orderLabels, unitLabel } from '@/lib/format';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const role = await getRole();
  if (role === 'WAREHOUSE') {
    return new NextResponse('Vai trò Kho không được phép xuất file hóa đơn có đơn giá/tổng tiền.', {
      status: 403,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const { code } = await context.params;
  const invoice = await getInvoice(code);
  if (!invoice) {
    return new NextResponse('Không tìm thấy hóa đơn.', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const rows = invoice.lines.map((line, index) => {
    const unitPrice = Number(line.price_per_input_unit);
    const lineTotal = unitPrice * line.input_qty;
    return [
      index + 1,
      line.sku,
      line.product_name,
      line.unit_name,
      line.input_qty,
      line.base_qty,
      unitLabel(line.base_unit),
      unitPrice,
      lineTotal,
    ];
  });

  const totalInputQty = invoice.lines.reduce((acc, l) => acc + l.input_qty, 0);
  const totalBaseQty = invoice.lines.reduce((acc, l) => acc + l.base_qty, 0);
  const totalAmount = Number(invoice.total_amount);

  return createXlsxResponse(`hoa-don-${invoice.invoice_code}.xlsx`, [
    {
      name: 'Hoa_don',
      title: `HÓA ĐƠN BÁN HÀNG — ${invoice.invoice_code}`,
      subtitle: 'G-CHOICE BY LNS CORPORATION · OMS SDL',
      metaLines: [
        ['Trạng thái hóa đơn', `${invoiceLabels[invoice.status] ?? invoice.status} (${invoice.status})`],
        ['Đơn bán nguồn (Order #)', `${invoice.order_code} · ${orderLabels[invoice.order_status] ?? invoice.order_status}`],
        ['Kênh bán & Mã sàn', `${channelLabel(invoice.channel)}${invoice.external_order_ref ? ` · ${invoice.external_order_ref}` : ''}`],
        ['Ngày đặt / Ngày phát hành', `${dateTime(invoice.order_created_at)} / ${dateTime(invoice.issued_at)}`],
        ...(invoice.voided_at ? [['Thời điểm hủy (Void)', dateTime(invoice.voided_at)] as [string, string]] : []),
        ['Khách hàng (Bill to)', `${invoice.customer_name}${invoice.customer_phone ? ` (${invoice.customer_phone})` : ''} — ${invoice.bill_to_address}`],
        ['Giao đến (Ship to)', invoice.ship_to_address],
        ['Phiếu xuất liên quan', invoice.shipment_code ?? 'Chưa xuất kho'],
        ['Người xuất file', `${roles[role].label} · ${dateTime(new Date())}`],
      ],
      columns: [
        { header: 'STT', width: 7, type: 'number' },
        { header: 'Mã SKU (Item #)', width: 16, type: 'text' },
        { header: 'Mô tả sản phẩm (Description)', width: 38, type: 'text' },
        { header: 'ĐVT bán', width: 14, type: 'text' },
        { header: 'SL bán (QTY)', width: 14, type: 'number' },
        { header: 'Quy đổi cơ sở', width: 15, type: 'number' },
        { header: 'ĐVT cơ sở', width: 12, type: 'text' },
        { header: 'Đơn giá (VND)', width: 18, type: 'currency' },
        { header: 'Thành tiền (VND)', width: 20, type: 'currency' },
      ],
      rows,
      totalsRow: [
        '',
        'TỔNG CỘNG',
        `${invoice.lines.length} dòng hàng`,
        '',
        totalInputQty,
        totalBaseQty,
        '',
        '',
        totalAmount,
      ],
    },
  ]);
}
