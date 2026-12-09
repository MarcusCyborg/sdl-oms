'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { RoleNotificationSummary } from '@/lib/data';
import { roles, type Role } from '@/lib/roles';

export function NotificationBell({ role, summary }: { role: Role; summary: RoleNotificationSummary }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    setOpen(false);
  }, [role, pathname]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const badgeLabel = summary.total > 99 ? '99+' : String(summary.total);

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className="bell-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={summary.total > 0 ? `Thông báo (${summary.total} việc cần xử lý)` : 'Thông báo'}
        onClick={() => setOpen(prev => !prev)}
      >
        <Bell size={18} strokeWidth={1.9} aria-hidden="true" />
        {summary.total > 0 && (
          <span className="bell-badge" aria-hidden="true">
            {badgeLabel}
          </span>
        )}
      </button>

      {open && (
        <div className="notif-popover" role="dialog" aria-label="Thông báo việc cần xử lý">
          <div className="notif-head">
            <div>
              <strong>Việc cần xử lý · {roles[role].label}</strong>
              <span>{summary.total > 0 ? `${summary.total} mục đang chờ` : 'Không có mục chờ'}</span>
            </div>
          </div>

          {summary.items.length === 0 ? (
            <div className="notif-empty">Hiện không có yêu cầu hay cảnh báo mới.</div>
          ) : (
            <div className="notif-list">
              {summary.items.map(item => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="notif-item"
                  onClick={() => setOpen(false)}
                >
                  <span className={`notif-dot ${item.tone}`} aria-hidden="true" />
                  <div className="notif-item-body">
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
