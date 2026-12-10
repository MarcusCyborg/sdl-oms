import Form from 'next/form';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Download, Plus, ShieldAlert, TriangleAlert } from 'lucide-react';
import { SectionTabsContainer, type TabItem } from '@/components/section-tabs';
import { Empty, PageHead, Panel, ProductMark, Status } from '@/components/ui';
import { getProduct } from '@/lib/data';
import {
  bucketLabels,
  channelLabel,
  currency,
  damageCreateUrl,
  damageLabels,
  damageUrl,
  dateTime,
  invoiceLabels,
  invoiceUrl,
  movementLabels,
  needsReorder,
  orderLabels,
  orderUrl,
  poCreateUrl,
  poStatusLabel,
  poStatusVariant,
  poUrl,
  qty,
  receiptUrl,
  returnUrl,
  shipmentUrl,
  signed,
  skuUrl,
  stockUnitLabel,
} from '@/lib/format';
import { buildCatalogueHref, buildCatalogueSkuHref, normalizeCatalogueQuery } from '@/lib/catalogue';
import { formatVnDate } from '@/lib/reporting/period';
import { roles } from '@/lib/roles';
import { getRole } from '@/lib/session';

export const dynamic = 'force-dynamic';

const buckets = [
  { key: 'ON_HAND', prop: 'on_hand', symbol: 'H' },
  { key: 'RESERVED', prop: 'reserved', symbol: 'R' },
  { key: 'QUARANTINE', prop: 'quarantine', symbol: 'Q' },
  { key: 'RETURNED_DAMAGED', prop: 'returned_damaged', symbol: 'D' },
] as const;

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ sku: string }>;
  searchParams: Promise<{ q?: string | string[]; from?: string | string[]; to?: string | string[]; bucket?: string | string[] }>;
}) {
  const [{ sku }, sp] = await Promise.all([params, searchParams]);
  const rawFrom = typeof sp.from === 'string' ? sp.from : undefined;
  const rawTo = typeof sp.to === 'string' ? sp.to : undefined;
  const rawBucket = typeof sp.bucket === 'string' ? sp.bucket : undefined;
  const [product, role] = await Promise.all([
    getProduct(sku, { from: rawFrom, to: rawTo, bucket: rawBucket }),
    getRole(),
  ]);
  if (!product) notFound();
  const catalogueQuery = role === 'SALES' ? normalizeCatalogueQuery(typeof sp.q === 'string' ? sp.q : '') : '';
  const skuSelfHref = catalogueQuery ? buildCatalogueSkuHref(product.sku, catalogueQuery) : skuUrl(product.sku);
  const unit = stockUnitLabel(product.base_unit, product.unit_name);
  const quantity = (value: number) => `${qty(value)} ${unit}`;
  const journal = product.journalTotals;
  const filter = product.appliedJournalFilter;
  const hasJournalFilter = Boolean(filter.from || filter.to || filter.bucket);
  const reorderWarning = needsReorder(product.on_hand, product.quarantine, product.reorder_point);

  const journalFilterDescParts: string[] = [];
  if (filter.from && filter.to) {
    journalFilterDescParts.push(`từ ${formatVnDate(filter.from)} đến ${formatVnDate(filter.to)}`);
  } else if (filter.from) {
    journalFilterDescParts.push(`từ ${formatVnDate(filter.from)}`);
  } else if (filter.to) {
    journalFilterDescParts.push(`đến ${formatVnDate(filter.to)}`);
  }
  if (filter.bucket) {
    journalFilterDescParts.push(`bucket ${bucketLabels[filter.bucket]} (${filter.bucket})`);
  }

  const skuExportParams = new URLSearchParams({ sku: product.sku });
  if (filter.from) skuExportParams.set('from', filter.from);
  if (filter.to) skuExportParams.set('to', filter.to);
  if (filter.bucket) skuExportParams.set('bucket', filter.bucket);
  const skuExportHref = `/ton-kho/xuat?${skuExportParams.toString()}`;

  const journalNode = (
    <div id="nhat-ky">
      <Panel
        title="Nhật ký kho"
        intro={
          hasJournalFilter
            ? `Đang lọc nhật ký (${journalFilterDescParts.join(' · ')}, giờ VN). Bảng Đối chiếu sổ kho bên trên vẫn tính trên toàn lịch sử.`
            : 'Lần từ mỗi biến động đến chứng từ đã ghi nhận.'
        }
        action={
          role === 'WAREHOUSE' || role === 'MANAGER' ? (
            <a href={skuExportHref} download className="btn btn-secondary">
              <Download size={16} aria-hidden="true" />
              Xuất Excel (.xlsx)
            </a>
          ) : undefined
        }
      >
        <Form action={`${skuUrl(product.sku)}#nhat-ky`} className="filter-toolbar journal-filter-bar">
          {catalogueQuery && <input type="hidden" name="q" value={catalogueQuery} />}
          <div className="journal-filter-fields">
            <div className="date-field">
              <label htmlFor="journal-from">Từ ngày</label>
              <input id="journal-from" type="date" name="from" defaultValue={filter.from ?? ''} />
            </div>
            <div className="date-field">
              <label htmlFor="journal-to">Đến ngày</label>
              <input id="journal-to" type="date" name="to" defaultValue={filter.to ?? ''} />
            </div>
            <div className="date-field">
              <label htmlFor="journal-bucket">Loại số dư (bucket)</label>
              <select id="journal-bucket" name="bucket" defaultValue={filter.bucket ?? ''}>
                <option value="">Tất cả bucket</option>
                <option value="ON_HAND">Tồn vật lý (ON_HAND)</option>
                <option value="RESERVED">Đã giữ (RESERVED)</option>
                <option value="QUARANTINE">Cách ly (QUARANTINE)</option>
                <option value="RETURNED_DAMAGED">Hoàn hỏng (RETURNED_DAMAGED)</option>
              </select>
            </div>
          </div>
          <div className="inline-actions">
            <button type="submit" className="btn btn-secondary">Lọc nhật ký</button>
            {hasJournalFilter && (
              <Link href={`${skuSelfHref}#nhat-ky`} className="text-link">Xóa lọc nhật ký</Link>
            )}
          </div>
        </Form>
        {product.movements.length === 0 ? (
          <Empty
            title={hasJournalFilter ? 'Không có biến động khớp bộ lọc' : 'Chưa có biến động'}
            text={
              hasJournalFilter
                ? 'Không có dòng nhật ký nào trong khoảng ngày hoặc bucket đã chọn.'
                : 'Các lượt nhập và thay đổi tồn đã ghi sẽ xuất hiện tại đây.'
            }
          >
            {hasJournalFilter && (
              <Link href={`${skuSelfHref}#nhat-ky`} className="text-link">Xem toàn bộ nhật ký</Link>
            )}
          </Empty>
        ) : (
        <><table className="data-table stack-table"><thead><tr><th scope="col">Nghiệp vụ</th><th scope="col">Chứng từ</th><th scope="col">Biến động</th><th scope="col">Ghi nhận</th></tr></thead>
          <tbody>{product.movements.map(movement => {
            const label = movementLabels[movement.movement_type] ?? movement.movement_type;
            let docLink = <span className="secondary">—</span>;
            if (movement.ref_type === 'GOODS_RECEIPT' && movement.receipt_code) {
              docLink = <Link className="text-link code" href={receiptUrl(movement.receipt_code)}>{movement.receipt_code}</Link>;
            } else if (movement.ref_type === 'SALES_ORDER' && movement.order_code) {
              docLink = <Link className="text-link code" href={orderUrl(movement.order_code)}>{movement.order_code}</Link>;
            } else if (movement.ref_type === 'SHIPMENT' && movement.shipment_code) {
              docLink = <Link className="text-link code" href={shipmentUrl(movement.shipment_code)}>{movement.shipment_code}</Link>;
            } else if (movement.ref_type === 'DAMAGE_RECORD' && movement.damage_code) {
              docLink = <Link className="text-link code" href={damageUrl(movement.damage_code)}>{movement.damage_code}</Link>;
            } else if (movement.ref_type === 'SALES_RETURN' && movement.return_code) {
              docLink = <Link className="text-link code" href={returnUrl(movement.return_code)}>{movement.return_code}</Link>;
            }
            return <tr key={movement.id}>
              <th scope="row">{label}<small className="cell-sub code">{movement.movement_type} / {movement.balance_bucket}</small></th>
              <td data-label="Chứng từ">
                {docLink}
                {movement.sales_order_item_id && <small className="cell-sub code">Dòng: {movement.sales_order_item_id}</small>}
              </td>
              <td data-label="Biến động"><strong className={movement.qty_delta > 0 ? 'positive' : ''}>{signed(movement.qty_delta)} {unit}</strong></td>
              <td data-label="Ghi nhận">{dateTime(movement.created_at)}<small className="cell-sub">{movement.actor}</small></td>
            </tr>;
          })}</tbody>
        </table><div className="panel-foot">{hasJournalFilter ? `${qty(product.movements.length)} dòng nhật ký trong bộ lọc (toàn lịch sử: ${qty(product.totalMovementCount)} dòng)` : `${qty(product.movements.length)} dòng nhật ký`}</div></>)}
      </Panel>
    </div>
  );

  const ordersNode = (
    <Panel title="Đơn bán, giữ hàng & phiếu xuất liên quan" intro="Truy vết từ SKU đến đơn bán, lượng đang giữ, invoice và phiếu xuất.">
      {product.orderLinks.length === 0 ? (
        <Empty title="Chưa có đơn bán liên quan" text="Đơn bán, dòng giữ và phiếu xuất của SKU này sẽ xuất hiện tại đây." />
      ) : (
        <table className="data-table stack-table">
          <thead>
            <tr>
              <th scope="col">Đơn bán</th>
              <th scope="col">Kênh / Khách</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Số lượng đơn</th>
              <th scope="col">Đang giữ</th>
              <th scope="col">Invoice</th>
              <th scope="col">Phiếu xuất</th>
            </tr>
          </thead>
          <tbody>
            {product.orderLinks.map(link => (
              <tr key={link.order_code}>
                <th scope="row"><Link href={orderUrl(link.order_code)} className="text-link code">{link.order_code}</Link></th>
                <td data-label="Kênh / Khách">{channelLabel(link.channel)} · {link.customer_name}</td>
                <td data-label="Trạng thái"><Status variant={link.status === 'DRAFT' ? 'neutral' : 'ok'}>{orderLabels[link.status] ?? link.status}</Status></td>
                <td data-label="Số lượng đơn">{quantity(link.line_base_qty)}</td>
                <td data-label="Đang giữ"><strong>{quantity(link.reserved_line_qty)}</strong></td>
                <td data-label="Invoice">
                  {link.invoice_code ? (
                    <>
                      <Link href={invoiceUrl(link.invoice_code)} className="text-link code">{link.invoice_code}</Link>
                      {link.invoice_status && <small className="cell-sub">{invoiceLabels[link.invoice_status] ?? link.invoice_status}</small>}
                    </>
                  ) : '—'}
                </td>
                <td data-label="Phiếu xuất">{link.shipment_code ? <Link href={shipmentUrl(link.shipment_code)} className="text-link code">{link.shipment_code}</Link> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );

  const purchasesNode = product.purchaseLinks.length > 0 ? (
    <Panel title="Đơn mua hàng (PO) liên quan" intro="Theo dõi tiến độ đặt, nhận và lượng đang về của SKU qua từng đơn mua.">
      <table className="data-table stack-table">
        <thead>
          <tr>
            <th scope="col">Mã PO</th>
            <th scope="col">Nhà cung cấp</th>
            <th scope="col">Trạng thái</th>
            <th scope="col">Đã đặt</th>
            <th scope="col">Đã nhận</th>
            <th scope="col">Chưa giao</th>
            <th scope="col">Đang về</th>
          </tr>
        </thead>
        <tbody>
          {product.purchaseLinks.map(po => (
            <tr key={po.po_code}>
              <th scope="row"><Link href={poUrl(po.po_code)} className="text-link code">{po.po_code}</Link></th>
              <td data-label="Nhà cung cấp">{po.supplier_name}</td>
              <td data-label="Trạng thái">
                <Status variant={poStatusVariant(po.status, po.approved_by, po.sent_at)}>
                  {poStatusLabel(po.status, po.approved_by, po.sent_at)}
                </Status>
              </td>
              <td data-label="Đã đặt">{quantity(po.ordered_qty)}</td>
              <td data-label="Đã nhận">{quantity(po.received_qty)}</td>
              <td data-label="Chưa giao">{quantity(po.undelivered_qty)}</td>
              <td data-label="Đang về">{quantity(po.incoming_qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  ) : null;

  const exceptionsCount = product.damageLinks.length + product.returnLinks.length;
  const exceptionsNode = exceptionsCount > 0 ? (
    <>
      {product.damageLinks.length > 0 && (
        <Panel title="Hồ sơ hàng hỏng trong kho liên quan" intro="Truy vết các lần cách ly và duyệt hủy hàng hỏng của SKU này.">
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Mã hồ sơ</th><th scope="col">Số lượng</th><th scope="col">Lý do</th><th scope="col">Trạng thái</th><th scope="col">Người báo / Duyệt</th></tr></thead>
            <tbody>{product.damageLinks.map(dmg => (
              <tr key={dmg.damage_code}>
                <th scope="row"><Link href={damageUrl(dmg.damage_code)} className="text-link code">{dmg.damage_code}</Link></th>
                <td data-label="Số lượng"><strong>{quantity(dmg.qty_base)}</strong></td>
                <td data-label="Lý do">{dmg.reason}</td>
                <td data-label="Trạng thái"><Status variant={dmg.status === 'QUARANTINED' ? 'warn' : 'ok'}>{damageLabels[dmg.status] ?? dmg.status}</Status></td>
                <td data-label="Người báo / Duyệt">{dmg.reported_by_name}{dmg.approved_by_name ? ` → ${dmg.approved_by_name}` : ''}</td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      )}

      {product.returnLinks.length > 0 && (
        <Panel title="Phiếu trả hàng liên quan" intro="Truy vết các lần nhận trả hàng tốt và hoàn hỏng từ phiếu xuất của SKU này.">
          <table className="data-table stack-table">
            <thead><tr><th scope="col">Mã phiếu trả</th><th scope="col">Phiếu xuất</th><th scope="col">Đơn bán</th><th scope="col">Tốt nhập lại</th><th scope="col">Hoàn hỏng</th><th scope="col">Khu hoàn</th></tr></thead>
            <tbody>{product.returnLinks.map(ret => (
              <tr key={ret.return_code}>
                <th scope="row"><Link href={returnUrl(ret.return_code)} className="text-link code">{ret.return_code}</Link></th>
                <td data-label="Phiếu xuất"><Link href={shipmentUrl(ret.shipment_code)} className="text-link code">{ret.shipment_code}</Link></td>
                <td data-label="Đơn bán"><Link href={orderUrl(ret.order_code)} className="text-link code">{ret.order_code}</Link></td>
                <td data-label="Tốt nhập lại"><strong className="positive">{quantity(ret.sellable_qty)}</strong></td>
                <td data-label="Hoàn hỏng"><strong>{quantity(ret.damaged_qty)}</strong></td>
                <td data-label="Khu hoàn">
                  {ret.damaged_qty === 0 ? <Status variant="neutral">Không có hỏng</Status>
                    : ret.damaged_written_off_at ? <Status variant="ok">Đã tất toán</Status>
                    : <Status variant="warn">Chờ Quản lý hủy</Status>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      )}
    </>
  ) : null;

  const traceSections = [
    { id: 'journal', node: journalNode },
    { id: 'orders', node: ordersNode },
    ...(purchasesNode ? [{ id: 'purchases', node: purchasesNode }] : []),
    ...(exceptionsNode ? [{ id: 'exceptions', node: exceptionsNode }] : []),
  ];

  const traceTabs: TabItem[] = [
    { id: 'all', label: 'Tất cả truy vết' },
    { id: 'journal', label: 'Nhật ký kho', count: product.movements.length },
    { id: 'orders', label: 'Đơn bán', count: product.orderLinks.length },
    ...(purchasesNode ? [{ id: 'purchases', label: 'Đơn mua (PO)', count: product.purchaseLinks.length }] : []),
    ...(exceptionsNode ? [{ id: 'exceptions', label: 'Hỏng & Trả', count: exceptionsCount, tone: 'warn' as const }] : []),
  ];

  return <>
    <PageHead
      title={product.name}
      description={`Đơn vị cơ sở: ${product.unit_name ?? unit}${product.brand ? ` · ${product.brand}` : ''}`}
      tag={<span className="sku-tag code">{product.sku}</span>}
      media={<ProductMark sku={product.sku} alt={product.name} size="lg" />}
      back={
        role === 'SALES'
          ? { href: buildCatalogueHref(catalogueQuery), label: 'Catalogue' }
          : { href: '/', label: roles[role].nav }
      }
      action={
        role === 'WAREHOUSE' ? (
          <div className="inline-actions">
            <Link href={`${damageCreateUrl}?sku=${encodeURIComponent(product.sku)}`} className="btn btn-secondary">
              <ShieldAlert size={16} aria-hidden="true" />
              Báo hỏng &amp; cách ly
            </Link>
            <Link href={`${poCreateUrl}?sku=${encodeURIComponent(product.sku)}${reorderWarning ? '&reason=reorder' : ''}`} className="btn btn-primary">
              <Plus size={16} aria-hidden="true" />
              Đề nghị mua (PO)
            </Link>
          </div>
        ) : undefined
      }
    />
    <div className="detail-stack">
      {reorderWarning && (
        <div className="banner banner-warn" role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Cảnh báo dưới ngưỡng nhập</strong>
            <span>Tồn thực tế chưa cách ly H − Q = {quantity(product.on_hand - product.quarantine)} thấp hơn ngưỡng {quantity(product.reorder_point)}.</span>
          </div>
        </div>
      )}

      <Panel title="Số dư và khả dụng" intro="Khả dụng = tồn vật lý − đã giữ − cách ly. Hàng đang về được theo dõi riêng.">
        <dl className="metric-band">
          <div><dt>Khả dụng</dt><dd className="positive">{quantity(product.available)}</dd></div>
          <div><dt>Đang về</dt><dd>{quantity(product.incoming)}</dd></div>
          {role === 'SALES' && product.price !== null ? <div><dt>Đơn giá / {unit}</dt><dd>{currency(product.price)}</dd></div> : <div><dt>Ngưỡng nhập</dt><dd>{quantity(product.reorder_point)}</dd></div>}
        </dl>
      </Panel>

      <Panel title="Đối chiếu sổ kho" intro="So sánh số dư lưu với tổng biến động đã ghi theo từng loại tồn."
        action={<Status variant={product.mismatch ? 'warn' : 'ok'}>{product.mismatch ? 'Có chênh lệch' : 'Khớp sổ'}</Status>}>
        <table className="data-table stack-table"><thead><tr><th scope="col">Loại số dư</th><th scope="col">Số dư</th><th scope="col">Tổng nhật ký</th><th scope="col">Chênh lệch</th></tr></thead>
          <tbody>{buckets.map(item => <tr key={item.key}>
            <th scope="row">{bucketLabels[item.key]} <span className="secondary">({item.symbol})</span></th>
            <td data-label="Số dư"><strong>{quantity(product[item.prop])}</strong></td>
            <td data-label="Tổng nhật ký">{quantity(journal[item.key])}</td>
            <td data-label="Chênh lệch" className={product[item.prop] === journal[item.key] ? 'secondary' : 'warning-text'}>{signed(product[item.prop] - journal[item.key])} {unit}</td>
          </tr>)}</tbody>
        </table>
      </Panel>

      <SectionTabsContainer tabs={traceTabs} sections={traceSections} ariaLabel="Chuyển nhóm truy vết SKU" />

      {role === 'SALES' && <Panel title="Quy cách bán"><table className="data-table stack-table"><thead><tr><th scope="col">Đơn vị bán</th><th scope="col">Quy đổi</th><th scope="col">Đơn giá</th></tr></thead>
        <tbody>{product.units.map(item => <tr key={item.unit_name}><th scope="row">{item.unit_name}</th><td data-label="Quy đổi">{quantity(item.base_qty_per_unit)}</td><td data-label="Đơn giá">{currency(item.catalogue_price)}</td></tr>)}</tbody>
      </table></Panel>}
    </div>
  </>;
}
