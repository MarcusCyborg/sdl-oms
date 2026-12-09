import { PageHead, Panel, ReceiptList } from '@/components/ui';
import { listReceipts } from '@/lib/data';

export default async function ReceiptsPage() {
  const receipts = await listReceipts(50);
  return <><PageHead title="Phiếu nhập kho" description="Tra phiếu đã nhận, đơn mua nguồn và sản phẩm thực nhập." />
    <Panel title="Phiếu đã ghi nhận"><ReceiptList receipts={receipts} /></Panel></>;
}
