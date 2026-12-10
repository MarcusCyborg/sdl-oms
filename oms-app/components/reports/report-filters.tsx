'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { REPORT_CHANNELS, REPORT_GRAINS, REPORT_PRESETS, type DemoPeriodShortcut } from './filter-options';
import { buildReportHref, type ReportUrlState } from './url';

export function ReportFilters({
  state,
  rawFrom,
  rawTo,
  periodError,
  demoPeriod,
}: {
  state: ReportUrlState;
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
      buildReportHref(state, {
        preset: 'custom',
        from: fromInput,
        to: toInput,
        page: 1,
        drillFrom: undefined,
        drillTo: undefined,
        drillPage: 1,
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

  const showGrainControl = state.tab === 'luong-kho';
  const showChannelControl = state.tab === 'chung-tu' && (state.metric === 'so' || state.metric === 'invoice');

  return (
    <section className="panel report-controls" aria-label="Bộ lọc kỳ báo cáo">
      <div className="report-controls-row">
        <div className="control-group">
          <span className="control-label">Kỳ báo cáo (Giờ Việt Nam)</span>
          <div className="preset-pills" role="group" aria-label="Chọn nhanh kỳ báo cáo">
            {demoPeriod && (
              <Link
                href={buildReportHref(state, {
                  preset: 'custom',
                  from: demoPeriod.from,
                  to: demoPeriod.to,
                  grain: state.tab === 'luong-kho' ? demoPeriod.grain : state.grain,
                  page: 1,
                  drillFrom: undefined,
                  drillTo: undefined,
                  drillPage: 1,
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
                  href={buildReportHref(state, {
                    preset: p.id,
                    from: '',
                    to: '',
                    page: 1,
                    drillFrom: undefined,
                    drillTo: undefined,
                    drillPage: 1,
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
            <label htmlFor="report-from">Từ ngày</label>
            <input
              id="report-from"
              type="date"
              name="from"
              value={fromInput}
              onChange={e => setFromInput(e.currentTarget.value)}
            />
          </div>
          <div className="date-field">
            <label htmlFor="report-to">Đến ngày</label>
            <input
              id="report-to"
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

      {(showGrainControl || showChannelControl) && (
        <div className="report-controls-row report-controls-secondary">
          {showGrainControl && (
            <div className="control-group">
              <span className="control-label">Nhóm thời gian</span>
              <div className="preset-pills" role="group" aria-label="Nhóm dữ liệu biểu đồ">
                {REPORT_GRAINS.map(g => {
                  const active = state.grain === g.id;
                  return (
                    <Link
                      key={g.id}
                      href={buildReportHref(state, { grain: g.id })}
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
          )}

          {showChannelControl && (
            <div className="control-group">
              <span className="control-label">Kênh bán (chứng từ đơn bán &amp; hóa đơn)</span>
              <div className="preset-pills" role="group" aria-label="Lọc kênh bán">
                {REPORT_CHANNELS.map(c => {
                  const active = (state.drillChannel || state.channel) === c.id;
                  return (
                    <Link
                      key={c.id || 'all'}
                      href={buildReportHref(state, {
                        channel: c.id,
                        drillChannel: undefined,
                        drillPage: 1,
                      })}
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
          )}
        </div>
      )}
    </section>
  );
}
