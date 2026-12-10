'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Search, X } from 'lucide-react';
import { ProductIdentityCell, ProductOpenCell } from '@/components/product-cell';
import { Empty, Panel } from '@/components/ui';
import {
  buildCatalogueHref,
  buildCatalogueSkuHref,
  matchesCatalogueProduct,
  normalizeCatalogueQuery,
} from '@/lib/catalogue';
import type { Product } from '@/lib/data';
import { currency, qty, stockUnitLabel } from '@/lib/format';

function CatalogueUrlSync({
  lastSyncedQueryRef,
  onExternalSync,
}: {
  lastSyncedQueryRef: { current: string };
  onExternalSync: (nextQuery: string) => void;
}) {
  const searchParams = useSearchParams();

  useEffect(() => {
    const urlQuery = normalizeCatalogueQuery(searchParams.get('q'));
    const browserQuery = normalizeCatalogueQuery(
      new URLSearchParams(window.location.search).get('q'),
    );
    if (urlQuery === browserQuery && urlQuery !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = urlQuery;
      onExternalSync(urlQuery);
    }
  }, [searchParams, lastSyncedQueryRef, onExternalSync]);

  return null;
}

export function SalesCatalogue({
  products,
  initialQuery,
}: {
  products: Product[];
  initialQuery: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const lastSyncedQueryRef = useRef(normalizeCatalogueQuery(initialQuery));
  const inputRef = useRef<HTMLInputElement>(null);

  const handleExternalSync = useCallback((nextQuery: string) => {
    setQuery(nextQuery);
  }, []);

  const syncUrl = useCallback((raw: string) => {
    const normalized = normalizeCatalogueQuery(raw);
    lastSyncedQueryRef.current = normalized;
    const nextHref = buildCatalogueHref(normalized);
    const currentHref = `${window.location.pathname}${window.location.search}`;
    if (currentHref !== nextHref) {
      window.history.replaceState(window.history.state, '', nextHref);
    }
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = normalizeCatalogueQuery(query);
    setQuery(trimmed);
    syncUrl(trimmed);
  };

  const handleClear = () => {
    setQuery('');
    syncUrl('');
    inputRef.current?.focus();
  };

  const trimmedQuery = normalizeCatalogueQuery(query);

  const filteredProducts = useMemo(() => {
    if (!trimmedQuery) return products;
    return products.filter(product => matchesCatalogueProduct(product, trimmedQuery));
  }, [products, trimmedQuery]);

  return (
    <Panel
      title="Sản phẩm đang bán"
      intro="Đơn giá theo quy cách cơ sở và số lượng còn bán được (khả dụng). Bấm sản phẩm để xem đủ quy cách bán."
    >
      <Suspense fallback={null}>
        <CatalogueUrlSync
          lastSyncedQueryRef={lastSyncedQueryRef}
          onExternalSync={handleExternalSync}
        />
      </Suspense>

      <form action="/catalogue" method="get" className="catalogue-toolbar" role="search" onSubmit={handleSubmit}>
        <label className="catalogue-search-label" htmlFor="catalogue-query">
          Tìm sản phẩm
        </label>
        <div className="catalogue-search-row">
          <div className="search catalogue-search-field">
            <Search size={17} aria-hidden="true" />
            <input
              ref={inputRef}
              id="catalogue-query"
              type="text"
              name="q"
              value={query}
              onChange={event => {
                const next = event.currentTarget.value;
                setQuery(next);
                syncUrl(next);
              }}
              placeholder="Nhập mã SKU, tên sản phẩm hoặc thương hiệu"
              maxLength={100}
              autoComplete="off"
            />
            <button type="submit">Tìm</button>
          </div>
          {trimmedQuery && filteredProducts.length > 0 && (
            <button type="button" className="btn btn-secondary" onClick={handleClear}>
              <X size={15} aria-hidden="true" />
              Xóa tìm kiếm
            </button>
          )}
        </div>
      </form>

      {products.length === 0 ? (
        <Empty
          kind="inventory"
          title="Chưa có sản phẩm đang bán"
          text="Sản phẩm đang bán sẽ xuất hiện ở đây khi có dữ liệu trong kho."
        />
      ) : filteredProducts.length === 0 ? (
        <Empty
          kind="search"
          title="Không tìm thấy sản phẩm phù hợp"
          text={`Không có sản phẩm nào khớp với “${trimmedQuery}”. Thử tìm theo mã SKU, tên sản phẩm hoặc thương hiệu.`}
        >
          <button type="button" className="btn btn-secondary" onClick={handleClear}>
            <X size={15} aria-hidden="true" />
            Xóa tìm kiếm
          </button>
        </Empty>
      ) : (
        <>
          <table className="data-table stack-table home-table">
            <thead>
              <tr>
                <th scope="col">Sản phẩm / SKU</th>
                <th scope="col">Quy cách</th>
                <th scope="col">Đơn giá</th>
                <th scope="col">Còn bán được</th>
                <th scope="col">
                  <span className="sr-only">Chi tiết</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map(product => {
                const unit = stockUnitLabel(product.base_unit, product.unit_name);
                const detailHref = buildCatalogueSkuHref(product.sku, trimmedQuery);
                return (
                  <tr key={product.sku}>
                    <th scope="row">
                      <ProductIdentityCell
                        sku={product.sku}
                        name={product.name}
                        brand={product.brand}
                        href={detailHref}
                        isActive={product.is_active}
                        showInactiveTag={false}
                      />
                    </th>
                    <td data-label="Quy cách">
                      <span>{product.unit_name ?? unit}</span>
                      {product.unit_count > 1 && (
                        <small className="cell-sub">{product.unit_count} quy cách · xem chi tiết</small>
                      )}
                    </td>
                    <td data-label="Đơn giá">
                      <strong>{product.price === null ? '—' : currency(product.price)}</strong>
                      {product.price !== null && <span className="secondary"> / {unit}</span>}
                    </td>
                    <td data-label="Còn bán được">
                      <strong className={product.available > 0 ? 'positive' : 'warning-text'}>
                        {qty(product.available)}
                      </strong>{' '}
                      <span className="secondary">{unit}</span>
                    </td>
                    <ProductOpenCell sku={product.sku} href={detailHref} />
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="panel-foot">
            <span>
              {trimmedQuery
                ? `Hiển thị ${qty(filteredProducts.length)} / ${qty(products.length)} sản phẩm`
                : `${qty(products.length)} sản phẩm`}
            </span>
          </div>
        </>
      )}
    </Panel>
  );
}
