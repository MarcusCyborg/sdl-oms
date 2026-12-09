import { NextResponse, type NextRequest } from 'next/server';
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

  const result = await getInventoryLedgerReportServer({
    period,
    q,
    unit,
    showZero,
    page: 1,
    pageSize: 100000,
    paginate: false,
  });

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
