import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Navigation } from '@/components/navigation';
import { NotificationBell } from '@/components/notification-bell';
import { RoleSelect } from '@/components/role-select';
import { getRoleNotifications } from '@/lib/data';
import { getRole } from '@/lib/session';
import '@fontsource/be-vietnam-pro/latin-400.css';
import '@fontsource/be-vietnam-pro/vietnamese-400.css';
import '@fontsource/be-vietnam-pro/latin-500.css';
import '@fontsource/be-vietnam-pro/vietnamese-500.css';
import '@fontsource/be-vietnam-pro/latin-600.css';
import '@fontsource/be-vietnam-pro/vietnamese-600.css';
import '@fontsource/be-vietnam-pro/latin-700.css';
import '@fontsource/be-vietnam-pro/vietnamese-700.css';
import './globals.css';

export const metadata: Metadata = { title: { default: 'OMS SDL', template: '%s · OMS SDL' }, description: 'Quản lý đơn hàng và tồn kho SDL.' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const role = await getRole();
  const notifications = await getRoleNotifications(role);
  return <html lang="vi"><body>
    <a className="skip-link" href="#main-content">Đến nội dung chính</a>
    <div className="app-shell">
      <Link href="/" className="brand" aria-label="OMS SDL — Trang chính">
        <svg className="brand-mark" width="37" height="37" viewBox="0 0 37 37" fill="none" aria-hidden="true"><rect width="37" height="37" rx="10" fill="currentColor"/><path d="m9 24 7.1-11.2 4.2 6.6 2.3-3.4L28 24H9Z" stroke="#fff" strokeWidth="1.65" strokeLinejoin="round"/><path d="M12 29h13" stroke="#9FE6D0" strokeWidth="1.6" strokeLinecap="round"/></svg>
        <span><strong>OMS SDL</strong><small>Đơn hàng &amp; kho</small></span>
      </Link>
      <header className="topbar">
        <div className="topbar-left">
          <span className="workspace-label">Không gian làm việc</span>
          <NotificationBell role={role} summary={notifications} />
        </div>
        <RoleSelect role={role} />
      </header>
      <aside className="sidebar"><Navigation role={role} badges={notifications.byRoute} /><div className="sidebar-foot"><span />Dữ liệu demo</div></aside>
      <main id="main-content" className="main"><div className="frame">{children}</div></main>
    </div>
  </body></html>;
}
