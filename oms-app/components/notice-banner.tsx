'use client';

import { CheckCircle2, Info, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';

export function NoticeBanner({
  variant,
  title,
  children,
}: {
  variant: 'ok' | 'warn';
  title: string;
  children: ReactNode;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <div className={`banner ${variant === 'ok' ? 'banner-ok' : 'banner-warn'} banner-animated`} role="status">
      {variant === 'ok' ? <CheckCircle2 size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
      <div className="banner-content">
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
      <button
        type="button"
        className="banner-dismiss"
        aria-label="Đóng thông báo"
        onClick={() => setDismissed(true)}
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
