'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertTriangle, BarChart3, ClipboardList, Layers3, PackagePlus, PackageSearch, ReceiptText, Warehouse } from 'lucide-react';
import { roles, type Role } from '@/lib/roles';

export function Navigation({
  role,
  badges = {},
}: {
  role: Role;
  badges?: Partial<Record<string, number>>;
}) {
  const path = usePathname();
  if (!path) return null;
  const operationalLinks = [
    { href: '/don-ban', label: role === 'WAREHOUSE' ? 'Hàng chờ soạn' : 'Đơn bán', active: /^\/(don-ban|hoa-don|phieu-xuat)(\/|$)/.test(path), icon: ClipboardList },
    { href: '/don-mua', label: 'Đơn mua', active: /^\/don-mua(\/|$)/.test(path), icon: PackagePlus },
    { href: '/phieu-nhap', label: 'Phiếu nhập', active: /^\/phieu-nhap(\/|$)/.test(path), icon: ReceiptText },
    { href: '/hang-hong', label: 'Hàng hỏng & trả', active: /^\/(hang-hong|phieu-tra)(\/|$)/.test(path), icon: AlertTriangle },
  ];

  const links =
    role === 'MANAGER'
      ? [
          { href: '/', label: roles[role].nav, active: path === '/' || path.startsWith('/sku/'), icon: Layers3 },
          { href: '/bao-cao', label: 'Báo cáo chi tiết', active: path.startsWith('/bao-cao'), icon: BarChart3 },
          ...operationalLinks,
        ]
      : [
          { href: '/', label: roles[role].nav, active: path === '/' || path.startsWith('/sku/'), icon: role === 'SALES' ? PackageSearch : Warehouse },
          ...operationalLinks,
        ];

  return (
    <nav className="sidebar-nav" aria-label="Màn hình làm việc">
      <div className="nav-label">Nghiệp vụ</div>
      {links.map(({ icon: Icon, href, label, active }) => {
        const count = badges[href] ?? 0;
        return (
          <Link className="nav-link" key={href} href={href} aria-current={active ? 'page' : undefined}>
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
