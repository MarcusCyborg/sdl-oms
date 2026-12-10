import { skuUrl } from './format';

export function normalizeCatalogueQuery(raw?: string | null): string {
  return (raw ?? '').trim().slice(0, 100);
}

export function buildCatalogueHref(rawQuery?: string | null): string {
  const q = normalizeCatalogueQuery(rawQuery);
  return q ? `/catalogue?q=${encodeURIComponent(q)}` : '/catalogue';
}

export function buildCatalogueSkuHref(sku: string, rawQuery?: string | null): string {
  const base = skuUrl(sku);
  const q = normalizeCatalogueQuery(rawQuery);
  return q ? `${base}?q=${encodeURIComponent(q)}` : base;
}

export function matchesCatalogueProduct(
  product: { sku: string; name: string; brand: string | null },
  rawQuery: string,
): boolean {
  const q = normalizeCatalogueQuery(rawQuery).toLocaleLowerCase('vi');
  if (!q) return true;
  const haystack = [product.sku, product.name, product.brand]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('vi');
  return haystack.includes(q);
}
