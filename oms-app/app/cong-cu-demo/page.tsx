import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { DemoResetPanel } from '@/components/demo-reset-panel';
import { PageHead, Panel, Status } from '@/components/ui';
import { getDemoToolsOverview } from '@/lib/demo-reset/service';
import { dateTime, qty } from '@/lib/format';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

function maskProjectRef(ref: string): string {
  if (ref.length <= 8) return ref;
  return `${ref.slice(0, 4)}...${ref.slice(-4)}`;
}

export default async function DemoToolsPage() {
  const role = await getRole();

  if (role !== 'MANAGER') {
    return (
      <>
        <PageHead
          title="Công cụ demo"
          description="Khu vực khôi phục bộ dữ liệu mẫu dành riêng cho vai trò Admin/Manager."
          back={{ href: '/', label: 'Quay lại trang chính' }}
        />
        <div className="banner banner-warn" role="alert">
          <ShieldAlert size={18} aria-hidden="true" />
          <div>
            <strong>Không có quyền truy cập Công cụ demo</strong>
            <span>
              Vai trò hiện tại ({role}) chỉ phục vụ thử nghiệm nghiệp vụ bán hàng / kho. Vui lòng chuyển sang vai trò Admin/Manager nếu cần thao tác khôi phục bộ mẫu.
            </span>
            <div style={{ marginTop: 8 }}>
              <Link href="/" className="text-link">Quay lại trang chính</Link>
            </div>
          </div>
        </div>
      </>
    );
  }

  const overview = await getDemoToolsOverview();

  return (
    <>
      <PageHead
        title="Công cụ demo"
        description="Quản lý và khôi phục bộ dữ liệu mẫu 12 tuần (tách riêng khỏi các nút duyệt chứng từ)."
        tag={
          <Status variant={overview.readyToReset ? 'ok' : 'warn'}>
            {overview.readyToReset ? 'Sẵn sàng khôi phục' : 'Đang khóa khôi phục'}
          </Status>
        }
        back={{ href: '/', label: 'Tổng quan quản trị' }}
      />

      <div className="detail-stack">
        <Panel title="Thông tin bộ mẫu đang gắn">
          <dl className="document-fields">
            <div>
              <dt>Phiên bản bộ mẫu</dt>
              <dd className="code">{overview.marker?.datasetVersion ?? 'demo-12w-catalog12-v2'}</dd>
            </div>
            <div>
              <dt>Kỳ báo cáo mặc định</dt>
              <dd>
                {overview.marker
                  ? `${overview.marker.demoPeriodFrom} → ${overview.marker.demoPeriodTo}`
                  : '2026-09-21 → 2026-12-09'}
              </dd>
            </div>
            <div>
              <dt>Môi trường DB đích</dt>
              <dd className="code">
                {overview.marker
                  ? `${overview.marker.environmentKind} · ref ${maskProjectRef(overview.marker.projectRef)}`
                  : 'Chưa cấu hình marker'}
              </dd>
            </div>
            <div>
              <dt>Phiên bản trạng thái (Epoch)</dt>
              <dd>
                {overview.datasetEpoch ? `#${qty(overview.datasetEpoch)}` : '—'}
                {overview.lastResetAt && (
                  <span className="secondary"> · Lần gần nhất: {dateTime(overview.lastResetAt)}</span>
                )}
              </dd>
            </div>
          </dl>
        </Panel>

        <DemoResetPanel overview={overview} />
      </div>
    </>
  );
}
