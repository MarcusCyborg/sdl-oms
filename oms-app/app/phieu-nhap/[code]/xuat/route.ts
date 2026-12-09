import { NextResponse, type NextRequest } from 'next/server';
import { getReceipt } from '@/lib/data';
import { createXlsxResponse } from '@/lib/export/xlsx';
import { dateTime, poStatusLabel, unitLabel } from '@/lib/format';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const [role, { code }] = await Promise.all([getRole(), context.params]);
  const receipt = await getReceipt(code);
  if (!receipt) {
    return new NextResponse('Không tìm thấy phiếu nhập kho.', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const rows = receipt.lines.map((line, index) => [
    index + 1,
    line.sku,
    line.name,
    line.unit_name,
    `1 ${line.unit_name} = ${line.base_qty_per_unit_snapshot} ${unitLabel(line.base_unit)}`,
    line.input_qty,
    line.received_base_qty,
    unitLabel(line.base_unit),
  ]);

  const totalInputQty = receipt.lines.reduce((acc, l) => acc + l.input_qty, 0);
  const totalBaseQty = receipt.lines.reduce((acc, l) => acc + l.received_base_qty, 0);

  return createXlsxResponse(`phieu-nhap-${receipt.receipt_code}.xlsx`, [
    {
      name: 'Phieu_nhap_IN',
      title: `PHIẾU NHẬP KHO (INVENTORY IN MONITOR) — ${receipt.receipt_code}`,
      subtitle: 'G-CHOICE BY LNS CORPORATION · OMS SDL',
      metaLines: [
        ['Approved By (Người duyệt PO)', receipt.po_approved_by_name ?? 'Chưa ghi nhận'],
        ['Date (Thời điểm nhận)', dateTime(receipt.received_at)],
        ['Đơn mua nguồn (PO #)', `${receipt.po_code} · ${poStatusLabel(receipt.po_status, receipt.po_approved_by, receipt.po_sent_at)}`],
        ['Nhà cung cấp (Supplier)', receipt.supplier],
        ['Thủ kho ghi nhận', receipt.actor],
        ['Ghi chú phiếu nhập', receipt.note ?? 'Không có'],
        ['Người xuất file', `${roles[role].label} · ${dateTime(new Date())}`],
      ],
      columns: [
        { header: 'NO.', width: 7, type: 'number' },
        { header: 'Mã SKU', width: 16, type: 'text' },
        { header: 'Description of Goods (Tên sản phẩm)', width: 38, type: 'text' },
        { header: 'Unit (ĐVT nhập)', width: 14, type: 'text' },
        { header: 'Specification (Quy cách)', width: 24, type: 'text' },
        { header: 'IN (SL chứng từ)', width: 16, type: 'number' },
        { header: 'IN (SL cơ sở)', width: 16, type: 'number' },
        { header: 'ĐVT cơ sở', width: 12, type: 'text' },
      ],
      rows,
      totalsRow: [
        '',
        'TOTAL',
        `${receipt.lines.length} dòng thực nhập`,
        '',
        '',
        totalInputQty,
        totalBaseQty,
        '',
      ],
    },
  ]);
}
