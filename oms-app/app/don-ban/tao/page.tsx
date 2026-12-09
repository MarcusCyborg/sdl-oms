import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { OrderForm } from '@/components/order-form';
import { PageHead, Panel } from '@/components/ui';
import { getOrderFormOptions } from '@/lib/data';
import { getRole } from '@/lib/session';

export default async function CreateOrderPage({ searchParams }: { searchParams: Promise<{ sku?: string | string[] }> }) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const preselectedSku = typeof params.sku === 'string' ? params.sku : undefined;

  if (role !== 'SALES') {
    return (
      <>
        <PageHead title="Tạo đơn bán" description="Tạo đơn bán sỉ hoặc đơn sàn TMĐT." back={{ href: '/don-ban', label: 'Đơn bán' }} />
        <div className="banner banner-warn" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Chỉ vai trò Sales Staff mới được tạo đơn bán</strong>
            <span>Hãy chuyển vai trò demo sang Sales Staff ở thanh trên cùng hoặc <Link href="/don-ban" className="text-link">quay lại danh sách</Link>.</span>
          </div>
        </div>
      </>
    );
  }

  const { customers, units } = await getOrderFormOptions();
  return (
    <>
      <PageHead
        title="Tạo đơn bán"
        description="Nhập kênh bán, khách hàng, địa chỉ và quy cách từng dòng hàng."
        back={{ href: '/don-ban', label: 'Đơn bán' }}
      />
      <Panel title="Thông tin đơn nháp" intro="Lưu Draft để kiểm tra thiếu hàng, hoặc lưu và xác nhận giữ tồn ngay.">
        <OrderForm customers={customers} units={units} preselectedSku={preselectedSku} />
      </Panel>
    </>
  );
}
