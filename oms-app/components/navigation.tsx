'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AlertTriangle, BarChart3, ClipboardList, Layers3, PackagePlus, PackageSearch, ReceiptText, Warehouse } from 'lucide-react';
import { roles, type Role } from '@/lib/roles';

function buildContextQuery(searchParams: URLSearchParams | null): string {
  if (!searchParams) return '';
  const period = searchParams.get('period')?.trim() ?? '';
  const from = searchParams.get('from')?.trim() ?? '';
  const to = searchParams.get('to')?.trim() ?? '';
  const grain = searchParams.get('grain')?.trim() ?? '';
  const channel = searchParams.get('channel')?.trim() ?? '';

  if (!period && !from && !to && !grain && !channel) return '';
  const next = new URLSearchParams();
  if (period) next.set('period', period);
  if (from) next.set('from', from);
  if (to) next.set('to', to);
  if (grain) next.set('grain', grain);
  if (channel) next.set('channel', channel);
  const qs = next.toString();
  return qs ? `?${qs}` : '';
}

function NavigationContent({
  role,
  badges = {},
  contextQuery,
}: {
  role: Role;
  badges?: Partial<Record<string, number>>;
  contextQuery: string;
}) {
  const path = usePathname();
  if (!path) return null;

  const homeHref = role === 'MANAGER' && contextQuery ? `/${contextQuery}` : '/';
  const reportHref = role === 'MANAGER' && contextQuery ? `/bao-cao${contextQuery}` : '/bao-cao';

  const operationalLinks = [
    { href: '/don-ban', badgeKey: '/don-ban', label: role === 'WAREHOUSE' ? 'Hàng chờ soạn' : 'Đơn bán', active: /^\/(don-ban|hoa-don|phieu-xuat)(\/|$)/.test(path), icon: ClipboardList },
    { href: '/don-mua', badgeKey: '/don-mua', label: 'Đơn mua', active: /^\/don-mua(\/|$)/.test(path), icon: PackagePlus },
    { href: '/phieu-nhap', badgeKey: '/phieu-nhap', label: 'Phiếu nhập', active: /^\/phieu-nhap(\/|$)/.test(path), icon: ReceiptText },
    { href: '/hang-hong', badgeKey: '/hang-hong', label: 'Hàng hỏng & trả', active: /^\/(hang-hong|phieu-tra)(\/|$)/.test(path), icon: AlertTriangle },
  ];

  const links =
    role === 'MANAGER'
      ? [
          { href: homeHref, badgeKey: '/', label: roles[role].nav, active: path === '/' || path.startsWith('/sku/'), icon: Layers3 },
          { href: reportHref, badgeKey: '/bao-cao', label: 'Báo cáo & đối soát', active: path.startsWith('/bao-cao'), icon: BarChart3 },
          ...operationalLinks,
        ]
      : role === 'SALES'
        ? [
            { href: '/', badgeKey: '/', label: roles[role].nav, active: path === '/', icon: Layers3 },
            { href: '/catalogue', badgeKey: '/catalogue', label: 'Catalogue', active: path === '/catalogue' || path.startsWith('/catalogue/') || path.startsWith('/sku/'), icon: PackageSearch },
            ...operationalLinks,
          ]
        : [
            { href: '/', badgeKey: '/', label: roles[role].nav, active: path === '/' || path.startsWith('/sku/'), icon: Warehouse },
            ...operationalLinks,
          ];

  return (
    <nav className="sidebar-nav" aria-label="Màn hình làm việc">
      <div className="nav-label">Nghiệp vụ</div>
      {links.map(({ icon: Icon, href, badgeKey, label, active }) => {
        const count = badges[badgeKey] ?? 0;
        return (
          <Link className="nav-link" key={badgeKey} href={href} aria-current={active ? 'page' : undefined}>
            <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
            {count > 0 && (
              <span className="nav-badge" aria-hidden="true">
                {count > 99 ? '99+' : count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function NavigationWithSearchParams({
  role,
  badges,
}: {
  role: Role;
  badges?: Partial<Record<string, number>>;
}) {
  const searchParams = useSearchParams();
  const contextQuery = role === 'MANAGER' ? buildContextQuery(searchParams) : '';
  return <NavigationContent role={role} badges={badges} contextQuery={contextQuery} />;
}

export function Navigation({
  role,
  badges = {},
}: {
  role: Role;
  badges?: Partial<Record<string, number>>;
}) {
  return (
    <Suspense fallback={<NavigationContent role={role} badges={badges} contextQuery="" />}>
      <NavigationWithSearchParams role={role} badges={badges} />
    </Suspense>
  );
}
