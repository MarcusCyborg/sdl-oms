import { NextResponse, type NextRequest } from 'next/server';
import { createXlsxResponse } from '@/lib/export/xlsx';
import { dateTime, unitLabel } from '@/lib/format';
import { buildInventoryLedgerCsv } from '@/lib/reporting/csv';
import { resolveReportPeriod } from '@/lib/reporting/period';
import { getInventoryLedgerReportServer } from '@/lib/reporting/server';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const role = await getRole();
  if (role !== 'MANAGER') {
    return new NextResponse('Chỉ vai trò Admin/Manager mới được xuất dữ liệu báo cáo.', {
      status: 403,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const sp = request.nextUrl.searchParams;
  const periodResolution = resolveReportPeriod({
    preset: sp.get('period'),
    from: sp.get('from'),
    to: sp.get('to'),
  });

  if (!periodResolution.ok) {
    return new NextResponse(periodResolution.error, {
      status: 400,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, private',
        Vary: 'Cookie',
      },
    });
  }

  const period = periodResolution.period;
  const q = (sp.get('q') ?? '').trim().slice(0, 100);
  const unit = (sp.get('unit') ?? '').trim();
  const showZero = sp.get('showZero') === '1';
  const format = (sp.get('format') ?? 'csv').trim().toLowerCase();

  const result = await getInventoryLedgerReportServer({
    period,
    q,
    unit,
    showZero,
    page: 1,
    pageSize: 100000,
    paginate: false,
  });

  if (format === 'xlsx') {
    const rows = result.rows.map(row => [
      row.sku,
      row.name,
      row.is_active ? 'Đang bán' : 'Ngừng bán',
      unitLabel(row.base_unit),
      row.opening_h,
      row.stock_in,
      row.return_restock,
      row.ship_out,
      row.write_off,
      row.closing_h,
    ]);

    const totals = result.rows.reduce(
      (acc, r) => {
        acc.open += r.opening_h;
        acc.inQty += r.stock_in;
        acc.ret += r.return_restock;
        acc.out += r.ship_out;
        acc.wo += r.write_off;
        acc.close += r.closing_h;
        return acc;
      },
      { open: 0, inQty: 0, ret: 0, out: 0, wo: 0, close: 0 },
    );

    return createXlsxResponse(`bao-cao-nhap-xuat-ton-${period.from}_den_${period.to}.xlsx`, [
      {
        name: 'Nhap_Xuat_Ton',
        title: `BÁO CÁO NHẬP – XUẤT – TỒN KHO (${period.from} → ${period.to})`,
        subtitle: 'G-CHOICE BY LNS CORPORATION · OMS SDL (Chỉ tính tồn vật lý ON_HAND)',
        metaLines: [
          ['Kỳ báo cáo', `${period.label} (${period.from} đến ${period.to})`],
          ['Công thức đối soát', 'H cuối kỳ = H đầu kỳ + Nhập mua + Hoàn tốt − Xuất bán − Hủy hỏng tại kho'],
          ['Bộ lọc áp dụng', [q ? `Tìm: "${q}"` : '', unit ? `ĐVT: ${unit}` : '', showZero ? 'Hiện cả dòng bằng 0' : 'Ẩn dòng bằng 0'].filter(Boolean).join(' · ')],
          ['Thời điểm xuất', dateTime(new Date())],
        ],
        columns: [
          { header: 'SKU', width: 15, type: 'text' },
          { header: 'Tên sản phẩm', width: 34, type: 'text' },
          { header: 'Trạng thái SKU', width: 14, type: 'text' },
          { header: 'ĐVT cơ sở', width: 12, type: 'text' },
          { header: 'H đầu kỳ', width: 14, type: 'number' },
          { header: 'Nhập mua (+)', width: 14, type: 'number' },
          { header: 'Hoàn tốt (+)', width: 14, type: 'number' },
          { header: 'Xuất bán (−)', width: 14, type: 'number' },
          { header: 'Hủy hỏng tại kho (−)', width: 18, type: 'number' },
          { header: 'H cuối kỳ', width: 14, type: 'number' },
        ],
        rows,
        totalsRow: [
          'TỔNG',
          `${result.rows.length} SKU`,
          '',
          '',
          totals.open,
          totals.inQty,
          totals.ret,
          totals.out,
          totals.wo,
          totals.close,
        ],
      },
    ]);
  }

  const csv = buildInventoryLedgerCsv(period, result.rows);
  const filename = `bao-cao-nhap-xuat-ton-${period.from}_den_${period.to}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store, private',
      Vary: 'Cookie',
    },
  });
}
