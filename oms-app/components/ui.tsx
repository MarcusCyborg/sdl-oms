import Link from 'next/link';
import { ArrowDownToLine, ArrowLeft, ArrowRight, Box, ClipboardList, PackageOpen, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { dateTime, receiptUrl } from '@/lib/format';
import type { Receipt } from '@/lib/data';

export function PageHead({
  title,
  description,
  back,
  tag,
  action,
}: {
  title: string;
  description: string;
  back?: { href: string; label: string };
  tag?: ReactNode;
  action?: ReactNode;
}) {
  return <header className="page-head">
    <div className="page-head-main">
      {back && <Link className="back-link" href={back.href}><ArrowLeft size={16} aria-hidden="true" />{back.label}</Link>}
      <div className="title-row"><h1>{title}</h1>{tag}</div>
      <p>{description}</p>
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

export function ProductMark() { return <span className="entity-icon"><Box size={19} strokeWidth={1.7} aria-hidden="true" /></span>; }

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
