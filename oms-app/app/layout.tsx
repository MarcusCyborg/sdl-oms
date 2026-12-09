import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { DatasetEpochProvider } from '@/components/dataset-epoch-provider';
import { Navigation } from '@/components/navigation';
import { NotificationBell } from '@/components/notification-bell';
import { RoleSelect } from '@/components/role-select';
import { RouteProgress } from '@/components/route-progress';
import { SidebarResetButton } from '@/components/sidebar-reset-button';
import { ThemeToggle } from '@/components/theme-toggle';
import { getRoleNotifications } from '@/lib/data';
import { getDemoResetConfig } from '@/lib/demo-reset/config';
import { getDatasetEpoch } from '@/lib/demo-reset/state';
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

const themeInitScript = `(function(){try{var t=localStorage.getItem('oms-theme')==='dark'?'dark':'light';document.documentElement.dataset.theme=t;}catch(e){}})();`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const role = await getRole();
  const demoResetEnabled = role === 'MANAGER' && getDemoResetConfig().enabled;
  const [notifications, datasetEpoch] = await Promise.all([
    getRoleNotifications(role),
    getDatasetEpoch(),
  ]);
  return <html lang="vi" data-role={role} suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
    </head>
    <body>
      <Suspense fallback={null}><RouteProgress /></Suspense>
      <a className="skip-link" href="#main-content">Đến nội dung chính</a>
      <div className="app-shell" data-role={role}>
        <Link href="/" className="brand" aria-label="OMS SDL — Trang chính">
          <svg className="brand-mark" width="37" height="37" viewBox="0 0 37 37" fill="none" aria-hidden="true"><rect width="37" height="37" rx="10" fill="currentColor"/><path d="m9 24 7.1-11.2 4.2 6.6 2.3-3.4L28 24H9Z" stroke="#fff" strokeWidth="1.65" strokeLinejoin="round"/><path d="M12 29h13" stroke="var(--brand-ray)" strokeWidth="1.6" strokeLinecap="round"/></svg>
          <span><strong>OMS SDL</strong><small>Đơn hàng &amp; kho</small></span>
        </Link>
        <header className="topbar">
          <div className="topbar-left">
            <RoleSelect role={role} />
          </div>
          <div className="topbar-right">
            <NotificationBell role={role} summary={notifications} />
            <ThemeToggle />
          </div>
        </header>
        <aside className="sidebar">
          <Navigation role={role} badges={notifications.byRoute} />
          <div className="sidebar-foot">
            {role === 'MANAGER' ? (
              <SidebarResetButton enabled={demoResetEnabled} />
            ) : (
              <>
                <span />
                Dữ liệu demo
              </>
            )}
          </div>
        </aside>
        <main id="main-content" className="main">
          <div className="frame">
            <DatasetEpochProvider epoch={datasetEpoch}>{children}</DatasetEpochProvider>
          </div>
        </main>
      </div>
    </body>
  </html>;
}
