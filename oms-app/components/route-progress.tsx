'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export function RouteProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [phase, setPhase] = useState<'idle' | 'active' | 'finishing'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentKey = `${pathname}?${searchParams?.toString() ?? ''}`;
  const lastKeyRef = useRef(currentKey);

  useEffect(() => {
    if (lastKeyRef.current !== currentKey) {
      lastKeyRef.current = currentKey;
      if (timerRef.current) clearTimeout(timerRef.current);
      setPhase(prev => (prev === 'active' ? 'finishing' : 'idle'));
      timerRef.current = setTimeout(() => setPhase('idle'), 260);
    }
  }, [currentKey]);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as HTMLElement | null)?.closest('a');
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;

      try {
        const dest = new URL(anchor.href, window.location.href);
        if (dest.origin !== window.location.origin) return;
        const samePathAndSearch = dest.pathname === window.location.pathname && dest.search === window.location.search;
        if (samePathAndSearch) return;
      } catch {
        return;
      }

      if (timerRef.current) clearTimeout(timerRef.current);
      setPhase('active');
      timerRef.current = setTimeout(() => setPhase('idle'), 6000);
    };

    document.addEventListener('click', handleClick, true);
    return () => {
      document.removeEventListener('click', handleClick, true);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const cls = phase === 'active' ? 'route-progress is-active' : phase === 'finishing' ? 'route-progress is-finishing' : 'route-progress';

  return (
    <div className={cls} aria-hidden="true">
      <div className="route-progress-bar" />
    </div>
  );
}
