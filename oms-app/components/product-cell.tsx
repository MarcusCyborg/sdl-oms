import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ProductMark } from '@/components/ui';

export function ProductIdentityCell({
  sku,
  name,
  brand,
  href,
  isActive = true,
  showInactiveTag = true,
  lowStock = false,
}: {
  sku: string;
  name: string;
  brand: string | null;
  href: string;
  isActive?: boolean;
  showInactiveTag?: boolean;
  lowStock?: boolean;
}) {
  return (
    <div className="product-cell">
      <ProductMark sku={sku} alt={name} size="md" />
      <div>
        <Link className="product-link" href={href}>
          {name}
        </Link>
        <div className="code secondary">
          {sku}
          {brand && ` · ${brand}`}
          {showInactiveTag && !isActive && ' · Ngừng bán'}
          {lowStock ? ' · Cần nhập thêm' : ''}
        </div>
      </div>
    </div>
  );
}

export function ProductOpenCell({ sku, href }: { sku: string; href: string }) {
  return (
    <td className="open-cell">
      <Link href={href} className="row-link" aria-label={`Xem chi tiết ${sku}`}>
        <span className="mobile-only">Xem chi tiết</span>
        <ArrowRight size={17} aria-hidden="true" />
      </Link>
    </td>
  );
}
