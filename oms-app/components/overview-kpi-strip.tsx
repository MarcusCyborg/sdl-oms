import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';

export type KpiCardItem = {
  id: string;
  label: string;
  scopeTag: string;
  value: string;
  unitLabel?: string;
  subtext: string;
  href: string;
  actionLabel: string;
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
};

export function OverviewKpiStrip({
  title = 'Tổng quan công việc',
  subtitle,
  action,
  cards,
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  cards: KpiCardItem[];
}) {
  return (
    <section className="kpi-strip" aria-labelledby="overview-heading">
      <div className="kpi-strip-head">
        <div>
          <h2 id="overview-heading">{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="kpi-grid">
        {cards.map(card => (
          <Link key={card.id} href={card.href} className={`kpi-card tone-${card.tone}`} data-kpi-id={card.id}>
            <div className="kpi-card-top">
              <span className="kpi-label">{card.label}</span>
              <span className="kpi-scope">{card.scopeTag}</span>
            </div>
            <div className="kpi-value-row">
              <strong className="kpi-value">{card.value}</strong>
              {card.unitLabel && <span className="kpi-unit">{card.unitLabel}</span>}
            </div>
            <div className="kpi-subtext">{card.subtext}</div>
            <div className="kpi-foot">
              <span>{card.actionLabel}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
