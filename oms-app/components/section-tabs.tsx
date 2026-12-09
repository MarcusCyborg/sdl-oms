'use client';

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type TabItem = {
  id: string;
  label: string;
  count?: number;
  tone?: 'default' | 'warn' | 'ok';
};

export function SegmentedTabs({
  tabs,
  activeId,
  onChange,
  ariaLabel,
}: {
  tabs: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ x: number; width: number; ready: boolean }>({
    x: 0,
    width: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const update = () => {
      const btn = btnRefs.current[activeId];
      if (!btn) return;
      setIndicator({
        x: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
      });
    };

    update();

    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [activeId, tabs]);

  return (
    <div className="tabs-wrap">
      <div className="tabs-bar" role="tablist" aria-label={ariaLabel} ref={barRef}>
        <span
          className={`tabs-indicator${indicator.ready ? ' is-ready' : ''}`}
          aria-hidden="true"
          style={{
            width: indicator.width,
            transform: `translateX(${indicator.x}px)`,
          }}
        />
        {tabs.map(tab => {
          const selected = tab.id === activeId;
          const countClass = tab.tone === 'warn' ? 'tab-count warn' : tab.tone === 'ok' ? 'tab-count ok' : 'tab-count';
          return (
            <button
              key={tab.id}
              ref={el => {
                btnRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              className="tab-btn"
              onClick={() => onChange(tab.id)}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && <span className={countClass}>{tab.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SectionTabsContainer({
  tabs,
  sections,
  ariaLabel = 'Lọc nhóm thông tin',
}: {
  tabs: TabItem[];
  sections: Array<{ id: string; node: ReactNode }>;
  ariaLabel?: string;
}) {
  const [activeId, setActiveId] = useState('all');
  const validTab = activeId === 'all' || tabs.some(t => t.id === activeId) ? activeId : 'all';
  const visibleSections = validTab === 'all' ? sections : sections.filter(s => s.id === validTab);

  return (
    <>
      {tabs.length > 2 && (
        <SegmentedTabs tabs={tabs} activeId={validTab} onChange={setActiveId} ariaLabel={ariaLabel} />
      )}
      {validTab === 'all' ? (
        visibleSections.map(section => <Fragment key={section.id}>{section.node}</Fragment>)
      ) : (
        <div key={validTab} className="detail-stack tab-panel-enter">
          {visibleSections.map(section => (
            <Fragment key={section.id}>{section.node}</Fragment>
          ))}
        </div>
      )}
    </>
  );
}
