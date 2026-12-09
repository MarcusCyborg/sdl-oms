import Form from 'next/form';
import Link from 'next/link';
import { ArrowRight, CircleAlert, CircleCheck, ClipboardList, Plus, Search, Truck } from 'lucide-react';
import { Empty, PageHead, Panel, ProductMark, ReceiptList, Status } from '@/components/ui';
import { findProducts, listPendingExceptionApprovals, listPendingPurchaseApprovals, listReadyDraftOrders, listReceipts, listReorderAlerts, listReservationBlockedOrders, listShortageDrafts } from '@/lib/data';
import { channelLabel, currency, damageLabels, damageUrl, dateTime, needsReorder, orderUrl, poCreateUrl, poUrl, qty, receiptUrl, returnUrl, skuUrl, unitLabel } from '@/lib/format';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const [role, params] = await Promise.all([getRole(), searchParams]);
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  const [products, receipts, reorderAlerts, shortageDrafts, pendingApprovals, pendingExceptions, blockedOrders, readyDrafts] = await Promise.all([
    findProducts(query),
    listReceipts(3),
    role === 'WAREHOUSE' || role === 'MANAGER' ? listReorderAlerts() : Promise.resolve([]),
    listShortageDrafts(),
    role === 'MANAGER' ? listPendingPurchaseApprovals() : Promise.resolve([]),
    role === 'MANAGER' ? listPendingExceptionApprovals() : Promise.resolve({ pendingDamageRecords: [], pendingReturnWriteOffs: [] }),
    listReservationBlockedOrders(),
    role === 'SALES' ? listReadyDraftOrders() : Promise.resolve([]),
  ]);
  const mismatches = products.filter(x => x.mismatch).length;
  const matchIcon = mismatches ? <CircleAlert size={22} aria-hidden="true" /> : <CircleCheck size={22} aria-hidden="true" />;
  const warehouse = role === 'WAREHOUSE';
  const sales = role === 'SALES';

  return <>
    <PageHead
      title={roles[role].title}
      description={roles[role].intro}
      action={
        sales ? (
          <Link href="/don-ban/tao" className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đơn bán</Link>
        ) : warehouse ? (
          <Link href={poCreateUrl} className="btn btn-primary"><Plus size={16} aria-hidden="true" />Tạo đề nghị mua</Link>
        ) : undefined
      }
    />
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
              const lowStock = !sales && needsReorder(product.on_hand, product.quarantine, product.reorder_point);
              return <tr key={product.sku}>
                <th scope="row">
                  <div className="product-cell">
                    <ProductMark />
                    <div>
                      <Link className="product-link" href={skuUrl(product.sku)}>{product.name}</Link>
                      <div className="code secondary">{product.sku}{lowStock ? ' · Cần nhập thêm' : ''}</div>
                    </div>
                  </div>
                </th>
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

      {role === 'MANAGER' && pendingApprovals.length > 0 && (
        <Panel title="Hàng đợi duyệt đề nghị mua (PO)" intro="Đơn mua Kho đã trình, chờ Quản lý duyệt hoặc trả sửa.">
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Mã PO</th><th scope="col">Nhà cung cấp</th><th scope="col">Lý do mua</th><th scope="col">Tổng đặt</th><th scope="col">Ngày lập</th><th scope="col"><span className="sr-only">Duyệt</span></th></tr></thead>
            <tbody>{pendingApprovals.map(po => (
              <tr key={po.id}>
                <th scope="row"><Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link></th>
                <td data-label="Nhà cung cấp">{po.supplier_name}</td>
                <td data-label="Lý do mua">{po.reason ?? <span className="secondary">—</span>}</td>
                <td data-label="Tổng đặt"><strong>{qty(po.ordered_total)}</strong> ({po.line_count} dòng)</td>
                <td data-label="Ngày lập">{dateTime(po.created_at)}</td>
                <td className="open-cell"><Link href={poUrl(po.po_code)} className="text-link">Xem &amp; duyệt</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      )}

      {role === 'MANAGER' && (pendingExceptions.pendingDamageRecords.length > 0 || pendingExceptions.pendingReturnWriteOffs.length > 0) && (
        <Panel title="Hàng đợi duyệt hủy hàng hỏng" intro="Hồ sơ cách ly trong kho và phiếu trả hoàn hỏng chờ Quản lý tất toán.">
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Chứng từ</th><th scope="col">Khu vực</th><th scope="col">SKU / Đơn nguồn</th><th scope="col">Số lượng</th><th scope="col">Ngày lập</th><th scope="col"><span className="sr-only">Xem &amp; duyệt</span></th></tr></thead>
            <tbody>
              {pendingExceptions.pendingDamageRecords.map(dmg => (
                <tr key={dmg.id}>
                  <th scope="row"><Link href={damageUrl(dmg.damage_code)} className="text-link code">{dmg.damage_code}</Link></th>
                  <td data-label="Khu vực"><Status variant="warn">{damageLabels[dmg.status] ?? dmg.status}</Status></td>
                  <td data-label="SKU / Đơn nguồn"><span className="code">{dmg.sku}</span> · {dmg.reason}</td>
                  <td data-label="Số lượng"><strong>{qty(dmg.qty_base)} {unitLabel(dmg.base_unit)}</strong></td>
                  <td data-label="Ngày lập">{dateTime(dmg.created_at)}</td>
                  <td className="open-cell"><Link href={damageUrl(dmg.damage_code)} className="text-link">Xem &amp; duyệt</Link></td>
                </tr>
              ))}
              {pendingExceptions.pendingReturnWriteOffs.map(ret => (
                <tr key={ret.id}>
                  <th scope="row"><Link href={returnUrl(ret.return_code)} className="text-link code">{ret.return_code}</Link></th>
                  <td data-label="Khu vực"><Status variant="warn">Khu hoàn hỏng (D)</Status></td>
                  <td data-label="SKU / Đơn nguồn">Đơn <span className="code">{ret.order_code}</span> · {ret.customer_name}</td>
                  <td data-label="Số lượng"><strong>{qty(ret.total_damaged)} đv cơ sở</strong></td>
                  <td data-label="Ngày lập">{dateTime(ret.created_at)}</td>
                  <td className="open-cell"><Link href={returnUrl(ret.return_code)} className="text-link">Xem &amp; duyệt</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {blockedOrders.length > 0 && (
        <Panel
          title="Đơn bán bị thiếu giữ — chặn bàn giao"
          intro={
            sales
              ? 'Đơn đã xác nhận/đang soạn bị nhả giữ do cách ly hàng hỏng trong kho; Kho cần giữ bù hoặc Sales có thể hủy trước xuất.'
              : 'Các dòng đơn đã xác nhận/đang soạn bị nhả giữ do cách ly hàng hỏng, cần giữ bù sau khi có hàng tốt.'
          }
        >
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Đơn bán</th><th scope="col">SKU</th><th scope="col">Đã giữ / Cần</th><th scope="col">Còn thiếu</th><th scope="col">Khả dụng (V)</th><th scope="col"><span className="sr-only">Mở đơn</span></th></tr></thead>
            <tbody>{blockedOrders.map(row => (
              <tr key={row.sales_order_item_id}>
                <th scope="row"><Link href={orderUrl(row.order_code)} className="text-link code">{row.order_code}</Link></th>
                <td data-label="SKU"><Link href={skuUrl(row.sku)} className="text-link code">{row.sku}</Link></td>
                <td data-label="Đã giữ / Cần">{qty(row.reserved_qty)} / {qty(row.base_qty)} {unitLabel(row.base_unit)}</td>
                <td data-label="Còn thiếu"><Status variant="warn">Thiếu {qty(row.shortage_qty)} {unitLabel(row.base_unit)}</Status></td>
                <td data-label="Khả dụng (V)"><strong>{qty(row.available_now)} {unitLabel(row.base_unit)}</strong></td>
                <td className="open-cell"><Link href={orderUrl(row.order_code)} className="text-link">Mở đơn</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      )}

      {sales && readyDrafts.length > 0 && (
        <Panel title="Đơn nháp đủ tồn — sẵn sàng xác nhận" intro="Các đơn nháp hiện đã đủ tồn khả dụng cho toàn bộ dòng hàng; Sales có thể mở lại để xác nhận và cấp invoice.">
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Mã đơn</th><th scope="col">Khách hàng</th><th scope="col">Kênh</th><th scope="col">Tổng tiền</th><th scope="col">Ngày lập</th><th scope="col"><span className="sr-only">Mở &amp; xác nhận</span></th></tr></thead>
            <tbody>{readyDrafts.map(order => (
              <tr key={order.id}>
                <th scope="row">
                  <Link href={orderUrl(order.order_code)} className="text-link code">{order.order_code}</Link>
                  {order.external_order_ref && <small className="cell-sub code">Sàn: {order.external_order_ref}</small>}
                </th>
                <td data-label="Khách hàng">{order.customer}</td>
                <td data-label="Kênh">{channelLabel(order.channel)}</td>
                <td data-label="Tổng tiền"><strong>{currency(order.total_amount)}</strong></td>
                <td data-label="Ngày lập">{dateTime(order.created_at)}</td>
                <td className="open-cell"><Link href={orderUrl(order.order_code)} className="text-link">Mở &amp; xác nhận</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      )}

      {(warehouse || role === 'MANAGER') && reorderAlerts.length > 0 && (
        <Panel title="Cảnh báo dưới ngưỡng nhập" intro="Xét theo tồn thực tế có thể dùng trong kho (H − Q < ngưỡng SKU).">
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Sản phẩm / SKU</th><th scope="col">H − Q</th><th scope="col">Ngưỡng</th><th scope="col">Đang về</th><th scope="col">Trạng thái</th>{warehouse && <th scope="col"><span className="sr-only">Đề nghị mua</span></th>}</tr></thead>
            <tbody>{reorderAlerts.map(item => {
              const unit = unitLabel(item.base_unit);
              const net = item.on_hand - item.quarantine;
              return <tr key={item.sku}>
                <th scope="row"><Link href={skuUrl(item.sku)} className="text-link code">{item.sku}</Link><small className="cell-sub">{item.name}</small></th>
                <td data-label="H − Q"><strong>{qty(net)} {unit}</strong></td>
                <td data-label="Ngưỡng">{qty(item.reorder_point)} {unit}</td>
                <td data-label="Đang về">{qty(item.incoming)} {unit}</td>
                <td data-label="Trạng thái"><Status variant="warn">Cần đặt thêm</Status></td>
                {warehouse && (
                  <td className="open-cell">
                    <Link href={`${poCreateUrl}?sku=${encodeURIComponent(item.sku)}&reason=reorder`} className="text-link">Đề nghị mua bù</Link>
                  </td>
                )}
              </tr>;
            })}</tbody>
          </table>
        </Panel>
      )}

      <div className="home-secondary">
        <Panel title="Phiếu nhập gần đây" action={<Link href="/phieu-nhap" className="text-link view-all">Xem tất cả <ArrowRight size={15} aria-hidden="true" /></Link>}>
          <ReceiptList receipts={receipts} />
        </Panel>
        <section className="work-note">
          <span className="note-icon">{sales ? <ClipboardList size={22} aria-hidden="true" /> : warehouse ? <Truck size={22} aria-hidden="true" /> : matchIcon}</span>
          <div><h2>{sales ? 'Đơn bán' : warehouse ? 'Hàng chờ soạn' : 'Kiểm tra sổ kho'}</h2>
            <p>
              {sales
                ? shortageDrafts.length
                  ? `Có ${qty(shortageDrafts.length)} dòng đơn nháp đang thiếu tồn khả dụng cần theo dõi.`
                  : 'Xem danh sách đơn bán sỉ và đơn sàn.'
                : warehouse
                  ? shortageDrafts.length
                    ? `Xem đơn đã xác nhận, đang soạn và ${qty(shortageDrafts.length)} dòng đơn nháp đang thiếu hàng.`
                    : 'Xem đơn đã xác nhận và đang chờ soạn.'
                  : products.length === 0
                    ? 'Tìm một SKU để đối chiếu số dư với nhật ký.'
                    : mismatches
                      ? `${qty(mismatches)} trên ${qty(products.length)} SKU trong danh sách có chênh lệch.`
                      : `${qty(products.length)} trên ${qty(products.length)} SKU trong danh sách có số dư khớp với nhật ký.`}
            </p>
            {(sales || warehouse) ? <Link className="text-link" href="/don-ban">{warehouse ? 'Xem hàng chờ soạn' : 'Xem đơn bán'} <ArrowRight size={15} aria-hidden="true" /></Link> : products.length === 1 && <Link className="text-link" href={`${skuUrl(products[0].sku)}#nhat-ky`}>Mở nhật ký kho <ArrowRight size={15} aria-hidden="true" /></Link>}
          </div>
        </section>
      </div>
    </div>
  </>;
}
