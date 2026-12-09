import { Download } from 'lucide-react';
import { PageHead, Panel, ReceiptList } from '@/components/ui';
import { listReceipts } from '@/lib/data';
import { getRole } from '@/lib/session';

export default async function ReceiptsPage() {
  const [role, receipts] = await Promise.all([getRole(), listReceipts(50)]);
  const canExportWarehouse = role === 'WAREHOUSE' || role === 'MANAGER';
  return <><PageHead
    title="Phiếu nhập kho"
    description="Tra phiếu đã nhận, đơn mua nguồn và sản phẩm thực nhập."
    action={canExportWarehouse ? (
      <a href="/ton-kho/xuat" download className="btn btn-secondary">
        <Download size={16} aria-hidden="true" />
        Xuất sổ kho (.xlsx)
      </a>
    ) : undefined}
  />
    <Panel title="Phiếu đã ghi nhận"><ReceiptList receipts={receipts} /></Panel></>;
}
