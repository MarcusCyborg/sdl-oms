import Form from 'next/form';
import Link from 'next/link';
import { ArrowRight, CircleCheck, CircleAlert, Search, ClipboardList, Truck } from 'lucide-react';
import { Empty, PageHead, Panel, ProductMark, ReceiptList, Status } from '@/components/ui';
import { findProducts, listReceipts } from '@/lib/data';
import { currency, qty, receiptUrl, skuUrl, unitLabel } from '@/lib/format';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  const [products, receipts] = await Promise.all([findProducts(query), listReceipts(3)]);
  const mismatches = products.filter(x => x.mismatch).length;
  const matchIcon = mismatches ? <CircleAlert size={22} aria-hidden="true" /> : <CircleCheck size={22} aria-hidden="true" />;
  const warehouse = role === 'WAREHOUSE';
  const sales = role === 'SALES';
  return <>
    <PageHead title={roles[role].title} description={roles[role].intro} />
    <div className="home-stack">
      <Panel title={sales ? 'Sản phẩm đang bán' : 'Số dư theo SKU'} intro={sales ? 'Đơn giá và lượng có thể bán theo từng mã.' : 'Chọn một SKU để xem bốn loại số dư và nhật ký.'}
        action={<Form action="/" className="search" role="search">
          <label className="sr-only" htmlFor="sku-query">Tìm SKU hoặc tên sản phẩm</label>
          <Search size={17} aria-hidden="true" /><input key={query} id="sku-query" name="q" defaultValue={query} placeholder="Tìm SKU hoặc tên sản phẩm" maxLength={100} />
          <button type="submit">Tìm</button>
        </Form>}>
        {products.length ? <>
          <table className="data-table stack-table home-table">
            <thead><tr><th scope="col">Sản phẩm / SKU</th>
              <th scope="col">{sales ? 'Đơn giá' : 'Tồn vật lý'}</th><th scope="col">{warehouse ? 'Đang về' : 'Khả dụng'}</th>
              <th scope="col">{role === 'MANAGER' ? 'Đối chiếu sổ' : 'Phiếu nhập gần nhất'}</th><th scope="col"><span className="sr-only">Chi tiết</span></th></tr></thead>
            <tbody>{products.map(product => {
              const unit = unitLabel(product.base_unit);
              const secondLabel = sales ? 'Đơn giá' : 'Tồn vật lý';
              const thirdLabel = warehouse ? 'Đang về' : 'Khả dụng';
              return <tr key={product.sku}>
                <th scope="row"><div className="product-cell"><ProductMark /><div><Link className="product-link" href={skuUrl(product.sku)}>{product.name}</Link><div className="code secondary">{product.sku}</div></div></div></th>
                <td data-label={secondLabel}>{sales ? <><strong>{product.price === null ? '—' : currency(product.price)}</strong>{product.price !== null && <span className="secondary"> / {unit}</span>}</> : <><strong>{qty(product.on_hand)}</strong> <span className="secondary">{unit}</span></>}</td>
                <td data-label={thirdLabel}><strong className={sales ? 'positive' : ''}>{qty(warehouse ? product.incoming : product.available)}</strong> <span className="secondary">{unit}</span></td>
                <td data-label={role === 'MANAGER' ? 'Đối chiếu sổ' : 'Phiếu nhập gần nhất'}>{role === 'MANAGER' ? <Status variant={product.mismatch ? 'warn' : 'ok'}>{product.mismatch ? 'Có chênh lệch' : 'Khớp sổ'}</Status> : product.latest_receipt ? <Link className="text-link code" href={receiptUrl(product.latest_receipt)}>{product.latest_receipt}</Link> : '—'}</td>
                <td className="open-cell"><Link href={skuUrl(product.sku)} className="row-link" aria-label={`Xem chi tiết ${product.sku}`}><span className="mobile-only">Xem chi tiết</span><ArrowRight size={17} aria-hidden="true" /></Link></td>
              </tr>;
            })}</tbody>
          </table>
          <div className="panel-foot">{qty(products.length)} SKU{query && <Link href="/" className="text-link">Xóa bộ lọc</Link>}</div>
        </> : <Empty kind={query ? 'search' : 'inventory'} title={query ? 'Không tìm thấy SKU' : 'Chưa có SKU'}
          text={query ? `Không có kết quả cho “${query}”. Thử tìm theo mã SKU hoặc tên sản phẩm.` : 'Sản phẩm sẽ xuất hiện ở đây khi có dữ liệu trong kho.'}>
          {query && <Link href="/" className="text-link">Xóa bộ lọc</Link>}
        </Empty>}
      </Panel>
      <div className="home-secondary">
        <Panel title="Phiếu nhập gần đây" action={<Link href="/phieu-nhap" className="text-link view-all">Xem tất cả <ArrowRight size={15} aria-hidden="true" /></Link>}>
          <ReceiptList receipts={receipts} />
        </Panel>
        <section className="work-note">
          <span className="note-icon">{sales ? <ClipboardList size={22} aria-hidden="true" /> : warehouse ? <Truck size={22} aria-hidden="true" /> : matchIcon}</span>
          <div><h2>{sales ? 'Đơn bán' : warehouse ? 'Hàng chờ soạn' : 'Kiểm tra sổ kho'}</h2>
            <p>{sales ? 'Xem danh sách đơn bán sỉ và đơn sàn.' : warehouse ? 'Xem đơn đã xác nhận và đang chờ soạn.' : products.length === 0 ? 'Tìm một SKU để đối chiếu số dư với nhật ký.' : mismatches ? `${qty(mismatches)} trên ${qty(products.length)} SKU trong danh sách có chênh lệch.` : `${qty(products.length)} trên ${qty(products.length)} SKU trong danh sách có số dư khớp với nhật ký.`}</p>
            {(sales || warehouse) ? <Link className="text-link" href="/don-ban">{warehouse ? 'Xem hàng chờ soạn' : 'Xem đơn bán'} <ArrowRight size={15} aria-hidden="true" /></Link> : products.length === 1 && <Link className="text-link" href={`${skuUrl(products[0].sku)}#nhat-ky`}>Mở nhật ký kho <ArrowRight size={15} aria-hidden="true" /></Link>}
          </div>
        </section>
      </div>
    </div>
  </>;
}
