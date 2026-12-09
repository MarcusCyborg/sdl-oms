import Link from 'next/link';
import { PageHead } from '@/components/ui';

export default function NotFound() {
  return <><PageHead title="Không tìm thấy dữ liệu" description="Kiểm tra lại đường dẫn hoặc quay về để tra SKU và chứng từ." /><Link className="text-link" href="/">Về trang chính</Link></>;
}
