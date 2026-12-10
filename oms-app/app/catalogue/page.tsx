import { redirect } from 'next/navigation';
import { SalesCatalogue } from '@/components/sales-catalogue';
import { PageHead } from '@/components/ui';
import { normalizeCatalogueQuery } from '@/lib/catalogue';
import { findProducts } from '@/lib/data';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function CataloguePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const role = await getRole();
  if (role !== 'SALES') {
    redirect('/');
  }

  const [params, products] = await Promise.all([searchParams, findProducts('', false)]);
  const initialQuery = normalizeCatalogueQuery(typeof params.q === 'string' ? params.q : '');

  return (
    <>
      <PageHead
        title="Catalogue bán hàng"
        description="Tra cứu sản phẩm, quy cách, đơn giá và số lượng còn bán được."
      />
      <div className="detail-stack">
        <SalesCatalogue products={products} initialQuery={initialQuery} />
      </div>
    </>
  );
}
