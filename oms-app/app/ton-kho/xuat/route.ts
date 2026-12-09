import { NextResponse, type NextRequest } from 'next/server';
import { getWarehouseExcelData } from '@/lib/export/queries';
import { createXlsxResponse } from '@/lib/export/xlsx';
import { bucketLabels, dateTime, movementLabels, needsReorder, unitLabel } from '@/lib/format';
import { toVnDateString } from '@/lib/reporting/period';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const role = await getRole();
  if (role !== 'WAREHOUSE' && role !== 'MANAGER') {
    return new NextResponse('Chỉ vai trò Kho hoặc Quản lý mới được xuất sổ theo dõi tồn kho.', {
      status: 403,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const sp = request.nextUrl.searchParams;
  const q = sp.get('q');
  const sku = sp.get('sku');
  const from = sp.get('from');
  const to = sp.get('to');
  const bucket = sp.get('bucket');
  const mismatchOnly = role === 'MANAGER' && sp.get('mismatch') === '1';

  const data = await getWarehouseExcelData({
    q,
    sku,
    from,
    to,
    bucket,
    mismatchOnly,
  });

  const dateStamp = toVnDateString(data.readAt);
  const filterSummaryParts: string[] = [];
  if (data.filters.sku) filterSummaryParts.push(`SKU: ${data.filters.sku}`);
  if (data.filters.q) filterSummaryParts.push(`Từ khóa: "${data.filters.q}"`);
  if (data.filters.from) filterSummaryParts.push(`Từ: ${data.filters.from}`);
  if (data.filters.to) filterSummaryParts.push(`Đến: ${data.filters.to}`);
  if (data.filters.bucket) filterSummaryParts.push(`Bucket: ${data.filters.bucket}`);
  if (data.filters.mismatchOnly) filterSummaryParts.push('Chỉ SKU lệch sổ');
  const filterDesc = filterSummaryParts.length > 0 ? filterSummaryParts.join(' · ') : 'Toàn bộ SKU đang kinh doanh';

  const invRows = data.inventoryRows.map(row => {
    const lowStock = needsReorder(row.on_hand, row.quarantine, row.reorder_point);
    const statusLabel = !row.is_active
      ? 'Ngừng bán'
      : lowStock
        ? 'Cần đặt thêm (H − Q < ngưỡng)'
        : 'Đủ định mức';
    return [
      row.sku,
      row.name,
      row.brand ?? '—',
      unitLabel(row.base_unit),
      row.pack_specs || unitLabel(row.base_unit),
      row.on_hand,
      row.reserved,
      row.quarantine,
      row.returned_damaged,
      row.available,
      row.incoming,
      row.reorder_point,
      statusLabel,
      row.written_off_total,
      row.latest_receipt ?? '—',
    ];
  });

  const totalsInv = data.inventoryRows.reduce(
    (acc, r) => {
      acc.h += r.on_hand;
      acc.r += r.reserved;
      acc.q += r.quarantine;
      acc.d += r.returned_damaged;
      acc.v += r.available;
      acc.inc += r.incoming;
      acc.wo += r.written_off_total;
      return acc;
    },
    { h: 0, r: 0, q: 0, d: 0, v: 0, inc: 0, wo: 0 },
  );

  const movementRows = data.movements.map(m => [
    dateTime(m.created_at),
    m.vn_date,
    m.sku,
    m.product_name,
    `${movementLabels[m.movement_type] ?? m.movement_type} (${m.movement_type})`,
    `${bucketLabels[m.balance_bucket]} (${m.balance_bucket})`,
    m.qty_delta,
    unitLabel(m.base_unit),
    m.ref_code || m.ref_type,
    m.actor,
  ]);

  const dailyRows = data.dailySummary.map(d => [
    d.vn_date,
    d.sku,
    d.product_name,
    unitLabel(d.base_unit),
    d.stock_in,
    d.return_restock,
    d.ship_out,
    d.write_off,
    d.net_on_hand,
  ]);

  const dailyTotals = data.dailySummary.reduce(
    (acc, d) => {
      acc.inQty += d.stock_in;
      acc.retQty += d.return_restock;
      acc.outQty += d.ship_out;
      acc.woQty += d.write_off;
      acc.net += d.net_on_hand;
      return acc;
    },
    { inQty: 0, retQty: 0, outQty: 0, woQty: 0, net: 0 },
  );

  const safeSkuSlug = data.filters.sku ? data.filters.sku.replace(/[^A-Za-z0-9._-]/g, '_') : '';
  const filename = safeSkuSlug
    ? `nhat-ky-sku-${safeSkuSlug}-${dateStamp}.xlsx`
    : `so-theo-doi-kho-${dateStamp}.xlsx`;

  return createXlsxResponse(filename, [
    {
      name: 'Ton_kho_va_Hang_huy',
      title: 'SỔ THEO DÕI TỒN KHO & HÀNG HỦY (INVENTORY & WRITE-OFF)',
      subtitle: 'G-CHOICE BY LNS CORPORATION · OMS SDL (Không bao gồm đơn giá tài chính)',
      metaLines: [
        ['Thời điểm chốt dữ liệu', dateTime(data.readAt)],
        ['Người xuất file', roles[role].label],
        ['Phạm vi lọc', filterDesc],
        ['Công thức chuẩn', 'Khả dụng (V) = Tồn vật lý (H) − Cách ly (Q) − Đã giữ (R)'],
      ],
      columns: [
        { header: 'Code (SKU)', width: 15, type: 'text' },
        { header: 'Products (Tên sản phẩm)', width: 34, type: 'text' },
        { header: 'Thương hiệu', width: 18, type: 'text' },
        { header: 'ĐVT cơ sở', width: 12, type: 'text' },
        { header: 'Quy cách (Unit/Carton)', width: 26, type: 'text' },
        { header: 'Inventory (H - Tồn vật lý)', width: 18, type: 'number' },
        { header: 'Đã giữ (R)', width: 13, type: 'number' },
        { header: 'Cách ly chờ hủy (Q)', width: 17, type: 'number' },
        { header: 'Hoàn hỏng chờ hủy (D)', width: 18, type: 'number' },
        { header: 'Khả dụng (V)', width: 14, type: 'number' },
        { header: 'Đang về (PO mở)', width: 15, type: 'number' },
        { header: 'Ngưỡng cảnh báo', width: 15, type: 'number' },
        { header: 'Tình trạng định mức', width: 24, type: 'text' },
        { header: 'Lũy kế hàng hủy (Write-off)', width: 20, type: 'number' },
        { header: 'Phiếu nhập gần nhất', width: 18, type: 'text' },
      ],
      rows: invRows,
      totalsRow: [
        'TỔNG',
        `${data.inventoryRows.length} SKU`,
        '',
        '',
        '',
        totalsInv.h,
        totalsInv.r,
        totalsInv.q,
        totalsInv.d,
        totalsInv.v,
        totalsInv.inc,
        '',
        '',
        totalsInv.wo,
        '',
      ],
    },
    {
      name: 'Nhat_ky_Xuat_Nhap_Huy',
      title: 'NHẬT KÝ CHI TIẾT XUẤT – NHẬP – HÀNG HỦY',
      subtitle: 'Truy vết từng biến động tồn kho đến chứng từ gốc (giờ Việt Nam)',
      metaLines: [
        ['Thời điểm xuất', dateTime(data.readAt)],
        ['Phạm vi lọc', filterDesc],
        ['Tổng số dòng nhật ký', String(data.movements.length)],
      ],
      columns: [
        { header: 'Thời điểm (VN)', width: 20, type: 'text' },
        { header: 'Ngày (YYYY-MM-DD)', width: 16, type: 'text' },
        { header: 'Code (SKU)', width: 15, type: 'text' },
        { header: 'Tên sản phẩm', width: 32, type: 'text' },
        { header: 'Nghiệp vụ', width: 26, type: 'text' },
        { header: 'Số dư tác động (Bucket)', width: 24, type: 'text' },
        { header: 'Biến động (+/-)', width: 15, type: 'signed' },
        { header: 'ĐVT cơ sở', width: 12, type: 'text' },
        { header: 'Mã chứng từ gốc', width: 20, type: 'text' },
        { header: 'Người thực hiện', width: 20, type: 'text' },
      ],
      rows: movementRows,
    },
    {
      name: 'Theo_doi_theo_ngay',
      title: 'BẢNG TỔNG HỢP XUẤT – NHẬP – HỦY THEO NGÀY (TỒN VẬT LÝ H)',
      subtitle: 'Chuẩn hóa từ bảng cột ngày Excel thủ công sang tổng hợp Ngày × SKU',
      metaLines: [
        ['Thời điểm xuất', dateTime(data.readAt)],
        ['Phạm vi lọc', filterDesc],
      ],
      columns: [
        { header: 'Ngày (VN)', width: 16, type: 'text' },
        { header: 'Code (SKU)', width: 15, type: 'text' },
        { header: 'Tên sản phẩm', width: 32, type: 'text' },
        { header: 'ĐVT cơ sở', width: 12, type: 'text' },
        { header: 'Nhập mua (+)', width: 15, type: 'number' },
        { header: 'Hoàn tốt (+)', width: 15, type: 'number' },
        { header: 'Xuất bán (−)', width: 15, type: 'number' },
        { header: 'Duyệt hủy (−)', width: 15, type: 'number' },
        { header: 'Biến động ròng (H)', width: 18, type: 'signed' },
      ],
      rows: dailyRows,
      totalsRow: [
        'TỔNG',
        `${data.dailySummary.length} dòng ngày×SKU`,
        '',
        '',
        dailyTotals.inQty,
        dailyTotals.retQty,
        dailyTotals.outQty,
        dailyTotals.woQty,
        dailyTotals.net,
      ],
    },
  ]);
}
