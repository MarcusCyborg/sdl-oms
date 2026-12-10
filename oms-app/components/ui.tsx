import Link from 'next/link';
import { ArrowDownToLine, ArrowLeft, ArrowRight, Box, ClipboardList, PackageOpen, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { dateTime, receiptUrl } from '@/lib/format';
import { getProductImage } from '@/lib/product-images';
import type { Receipt } from '@/lib/data';

export function PageHead({
  title,
  description,
  back,
  tag,
  media,
  action,
}: {
  title: string;
  description?: string;
  back?: { href: string; label: string };
  tag?: ReactNode;
  media?: ReactNode;
  action?: ReactNode;
}) {
  return <header className="page-head">
    <div className="page-head-main">
      {back && <Link className="back-link" href={back.href}><ArrowLeft size={16} aria-hidden="true" />{back.label}</Link>}
      {media ? (
        <div className="page-head-body">
          {media}
          <div className="page-head-copy">
            <div className="title-row"><h1>{title}</h1>{tag}</div>
            {description && <p>{description}</p>}
          </div>
        </div>
      ) : (
        <>
          <div className="title-row"><h1>{title}</h1>{tag}</div>
          {description && <p>{description}</p>}
        </>
      )}
    </div>
    {action}
  </header>;
}

export function Status({ children, variant = 'ok' }: { children: ReactNode; variant?: 'ok' | 'warn' | 'danger' | 'neutral' }) {
  return <span className={`status ${variant}`}><span className="status-dot" aria-hidden="true" />{children}</span>;
}

export function Panel({ title, intro, action, children }: { title: string; intro?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="panel"><div className="panel-head"><div><h2>{title}</h2>{intro && <p>{intro}</p>}</div>{action}</div>{children}</section>;
}

export function Empty({ title, text, kind = 'inventory', children }: { title: string; text: string; kind?: 'inventory' | 'orders' | 'search'; children?: ReactNode }) {
  const Icon = kind === 'orders' ? ClipboardList : kind === 'search' ? SearchX : PackageOpen;
  return <div className="empty"><span className="entity-icon"><Icon size={23} aria-hidden="true" /></span><h3>{title}</h3><p>{text}</p>{children}</div>;
}

const PRODUCT_MARK_PX = { sm: 36, md: 48, lg: 84 } as const;

export function ProductMark({
  sku,
  alt,
  size = 'md',
}: {
  sku?: string;
  alt?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const src = sku ? getProductImage(sku) : null;
  if (src) {
    const px = PRODUCT_MARK_PX[size];
    return (
      <span className={`product-thumb product-thumb-${size}`}>
        <img
          src={src}
          alt={alt ?? sku ?? ''}
          width={px}
          height={px}
          loading={size === 'lg' ? 'eager' : 'lazy'}
          decoding="async"
        />
      </span>
    );
  }
  const iconSize = size === 'sm' ? 16 : size === 'lg' ? 28 : 19;
  const sizeClass = size === 'sm' ? ' entity-icon-sm' : size === 'lg' ? ' entity-icon-lg' : '';
  return (
    <span className={`entity-icon${sizeClass}`}>
      <Box size={iconSize} strokeWidth={1.7} aria-hidden="true" />
    </span>
  );
}

export function ReceiptList({ receipts }: { receipts: Receipt[] }) {
  return receipts.length === 0 ? <Empty title="Chưa có phiếu nhập" text="Phiếu đã ghi nhận sẽ xuất hiện tại đây để tra theo đơn mua và SKU." /> :
    <ul className="receipt-list">
      {receipts.map(item => <li key={item.receipt_code}>
        <Link href={receiptUrl(item.receipt_code)} className="receipt-link">
          <span className="entity-icon"><ArrowDownToLine size={19} aria-hidden="true" /></span>
          <span><strong className="code">{item.receipt_code}</strong><span className="receipt-meta">{item.supplier} · {dateTime(item.received_at)}</span></span>
          <ArrowRight size={17} className="receipt-arrow" aria-hidden="true" />
        </Link>
      </li>)}
    </ul>;
}
