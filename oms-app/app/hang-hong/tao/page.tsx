import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { CreateDamageForm } from '@/components/returns-damage-actions';
import { PageHead, Panel } from '@/components/ui';
import { getDamageFormOptions } from '@/lib/data';
import { damageListUrl } from '@/lib/format';
import { getRole } from '@/lib/session';

export default async function CreateDamagePage({
  searchParams,
}: {
  searchParams: Promise<{ sku?: string | string[] }>;
}) {
  const [role, params, options] = await Promise.all([getRole(), searchParams, getDamageFormOptions()]);
  const initialSku = typeof params.sku === 'string' ? params.sku : undefined;
  const submissionToken = role === 'WAREHOUSE' ? randomUUID() : '';

  return (
    <>
      <PageHead
        title="Báo hỏng & cách ly hàng trong kho"
        description="Cách ly phần hàng hỏng đang nằm trong tồn kho chính (tối đa H − Q). Nếu thiếu hàng tốt giữ cho đơn, hệ thống nhả giữ từ đơn xác nhận muộn hơn trước."
        back={{ href: damageListUrl, label: 'Hàng hỏng & trả hàng' }}
      />

      <div className="detail-stack">
        {role !== 'WAREHOUSE' ? (
          <div className="banner banner-warn" role="status">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>
              <strong>Chỉ vai trò Warehouse Staff mới được lập hồ sơ hỏng</strong>
              <span>
                Đổi bộ chọn vai trò sang <strong>Warehouse Staff</strong> ở góc trên để ghi nhận cách ly hàng hỏng.{' '}
                <Link href={damageListUrl} className="text-link">Quay lại danh sách</Link>.
              </span>
            </div>
          </div>
        ) : (
          <Panel title="Thông tin cách ly hàng hỏng" intro="Tồn cách ly (Q) tăng ngay; H và D không đổi cho tới khi Quản lý duyệt hủy.">
            <div className="panel-body">
              <CreateDamageForm options={options} initialSku={initialSku} submissionToken={submissionToken} />
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
