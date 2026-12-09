'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { ReportChannelFilter, ReportGrain, ReportPeriodPreset } from '@/lib/reporting/period';
import { buildReportHref, type ReportUrlState } from './url';

const PRESETS: Array<{ id: Exclude<ReportPeriodPreset, 'custom'>; label: string }> = [
  { id: 'this_week', label: 'Tuần này' },
  { id: 'last_7d', label: '7 ngày gần nhất' },
  { id: 'this_month', label: 'Tháng này' },
  { id: 'last_month', label: 'Tháng trước' },
  { id: 'last_12w', label: '12 tuần' },
];

const GRAINS: Array<{ id: ReportGrain; label: string }> = [
  { id: 'day', label: 'Theo ngày' },
  { id: 'week', label: 'Theo tuần' },
  { id: 'month', label: 'Theo tháng' },
];

const CHANNELS: Array<{ id: ReportChannelFilter; label: string }> = [
  { id: '', label: 'Tất cả kênh' },
  { id: 'WHOLESALE', label: 'Bán sỉ' },
  { id: 'ECOMMERCE', label: 'Đơn sàn' },
];

export function ReportFilters({
  state,
  rawFrom,
  rawTo,
  periodError,
}: {
  state: ReportUrlState;
  rawFrom: string;
  rawTo: string;
  periodError: string | null;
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
        metric: undefined,
        drillFrom: undefined,
        drillTo: undefined,
        drillChannel: undefined,
        drillPage: undefined,
      }),
    );
  };

  return (
    <section className="panel report-controls" aria-label="Bộ lọc kỳ báo cáo">
      <div className="report-controls-row">
        <div className="control-group">
          <span className="control-label">Kỳ báo cáo (Giờ Việt Nam)</span>
          <div className="preset-pills" role="group" aria-label="Chọn nhanh kỳ báo cáo">
            {PRESETS.map(p => {
              const active = state.preset === p.id;
              return (
                <Link
                  key={p.id}
                  href={buildReportHref(state, {
                    preset: p.id,
                    from: '',
                    to: '',
                    page: 1,
                    metric: undefined,
                    drillFrom: undefined,
                    drillTo: undefined,
                    drillChannel: undefined,
                    drillPage: undefined,
                  })}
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

      {state.tab === 'dieu-hanh' && (
        <div className="report-controls-row report-controls-secondary">
          <div className="control-group">
            <span className="control-label">Độ chi tiết biểu đồ</span>
            <div className="preset-pills" role="group" aria-label="Nhóm dữ liệu biểu đồ">
              {GRAINS.map(g => {
                const active = state.grain === g.id;
                return (
                  <Link
                    key={g.id}
                    href={buildReportHref(state, { grain: g.id })}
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
            <span className="control-label">Kênh bán (chỉ áp dụng đơn bán &amp; hóa đơn)</span>
            <div className="preset-pills" role="group" aria-label="Lọc kênh bán">
              {CHANNELS.map(c => {
                const active = state.channel === c.id;
                return (
                  <Link
                    key={c.id || 'all'}
                    href={buildReportHref(state, {
                      channel: c.id,
                      drillChannel: undefined,
                      drillPage: 1,
                    })}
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
      )}
    </section>
  );
}
