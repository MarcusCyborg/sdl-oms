'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { REPORT_CHANNELS, REPORT_GRAINS, REPORT_PRESETS, type DemoPeriodShortcut } from '@/components/reports/filter-options';
import { buildDashboardHref, type DashboardUrlState } from '@/components/reports/url';

export function ManagerPeriodFilters({
  state,
  rawFrom,
  rawTo,
  periodError,
  demoPeriod,
}: {
  state: DashboardUrlState;
  rawFrom: string;
  rawTo: string;
  periodError: string | null;
  demoPeriod?: DemoPeriodShortcut | null;
}) {
  const router = useRouter();
  const [fromInput, setFromInput] = useState(rawFrom);
  const [toInput, setToInput] = useState(rawTo);

  useEffect(() => {
    setFromInput(rawFrom);
    setToInput(rawTo);
  }, [rawFrom, rawTo]);

  const handleCustomSubmit = (event: FormEvent) => {
    event.preventDefault();
    router.push(
      buildDashboardHref(state, {
        preset: 'custom',
        from: fromInput,
        to: toInput,
      }),
      { scroll: false },
    );
  };

  const isDemoShortcutActive = Boolean(
    demoPeriod &&
      state.preset === 'custom' &&
      state.from === demoPeriod.from &&
      state.to === demoPeriod.to,
  );

  return (
    <section className="panel report-controls" aria-label="Bộ lọc kỳ tổng quan">
      <div className="report-controls-row">
        <div className="control-group">
          <span className="control-label">Kỳ báo cáo (Giờ Việt Nam)</span>
          <div className="preset-pills" role="group" aria-label="Chọn nhanh kỳ tổng quan">
            {demoPeriod && (
              <Link
                href={buildDashboardHref(state, {
                  preset: 'custom',
                  from: demoPeriod.from,
                  to: demoPeriod.to,
                  grain: demoPeriod.grain,
                })}
                scroll={false}
                className={`pill-link${isDemoShortcutActive ? ' is-active' : ''}`}
                aria-current={isDemoShortcutActive ? 'true' : undefined}
              >
                Kỳ demo 12 tuần
              </Link>
            )}
            {REPORT_PRESETS.map(p => {
              const active = state.preset === p.id;
              return (
                <Link
                  key={p.id}
                  href={buildDashboardHref(state, {
                    preset: p.id,
                    from: '',
                    to: '',
                  })}
                  scroll={false}
                  className={`pill-link${active ? ' is-active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                >
                  {p.label}
                </Link>
              );
            })}
          </div>
        </div>

        <form className="custom-date-form" onSubmit={handleCustomSubmit}>
          <div className="date-field">
            <label htmlFor="dash-from">Từ ngày</label>
            <input
              id="dash-from"
              type="date"
              name="from"
              value={fromInput}
              onChange={e => setFromInput(e.currentTarget.value)}
            />
          </div>
          <div className="date-field">
            <label htmlFor="dash-to">Đến ngày</label>
            <input
              id="dash-to"
              type="date"
              name="to"
              value={toInput}
              onChange={e => setToInput(e.currentTarget.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary">
            Áp dụng
          </button>
        </form>
      </div>

      {periodError && (
        <div className="banner banner-error report-filter-error" role="alert">
          <div>
            <strong>Khoảng ngày không hợp lệ</strong>
            <span>{periodError}</span>
          </div>
        </div>
      )}

      <div className="report-controls-row report-controls-secondary">
        <div className="control-group">
          <span className="control-label">Nhóm thời gian</span>
          <div className="preset-pills" role="group" aria-label="Nhóm thời gian biểu đồ">
            {REPORT_GRAINS.map(g => {
              const active = state.grain === g.id;
              return (
                <Link
                  key={g.id}
                  href={buildDashboardHref(state, { grain: g.id })}
                  scroll={false}
                  className={`pill-link${active ? ' is-active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                >
                  {g.label}
                </Link>
              );
            })}
          </div>
        </div>

        <div className="control-group">
          <span className="control-label">Kênh bán</span>
          <div className="preset-pills" role="group" aria-label="Lọc kênh bán trên dashboard">
            {REPORT_CHANNELS.map(c => {
              const active = state.channel === c.id;
              return (
                <Link
                  key={c.id || 'all'}
                  href={buildDashboardHref(state, { channel: c.id })}
                  scroll={false}
                  className={`pill-link${active ? ' is-active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                >
                  {c.label}
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
