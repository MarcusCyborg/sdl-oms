import type { ReportChannelFilter, ReportGrain, ReportPeriodPreset, ReportTab } from '@/lib/reporting/period';

export type ReportUrlState = {
  tab: ReportTab;
  preset: ReportPeriodPreset;
  from: string;
  to: string;
  grain: ReportGrain;
  chart: 'orders' | 'flow';
  channel: ReportChannelFilter;
  flowUnit: string;
  flowSku: string;
  metric?: string;
  drillFrom?: string;
  drillTo?: string;
  drillChannel?: ReportChannelFilter;
  drillPage?: number;
  q?: string;
  unit?: string;
  showZero?: boolean;
  page?: number;
};

export function buildReportHref(
  base: ReportUrlState,
  overrides: Partial<ReportUrlState> = {},
  hash?: string,
): string {
  const merged: ReportUrlState = { ...base, ...overrides };
  const params = new URLSearchParams();
  params.set('tab', merged.tab);
  params.set('period', merged.preset);
  if (merged.preset === 'custom' || (merged.from && merged.to)) {
    params.set('from', merged.from);
    params.set('to', merged.to);
  }
  if (merged.tab === 'dieu-hanh') {
    params.set('grain', merged.grain);
    params.set('chart', merged.chart);
    if (merged.channel) params.set('channel', merged.channel);
    if (merged.flowSku) {
      params.set('flowSku', merged.flowSku);
    } else if (merged.flowUnit) {
      params.set('flowUnit', merged.flowUnit);
    }
    if (merged.metric) {
      params.set('metric', merged.metric);
      if (merged.drillFrom) params.set('drillFrom', merged.drillFrom);
      if (merged.drillTo) params.set('drillTo', merged.drillTo);
      if (merged.drillChannel) params.set('drillChannel', merged.drillChannel);
      if (merged.drillPage && merged.drillPage > 1) params.set('drillPage', String(merged.drillPage));
    }
  } else {
    if (merged.q) params.set('q', merged.q);
    if (merged.unit) params.set('unit', merged.unit);
    if (merged.showZero) params.set('showZero', '1');
    if (merged.page && merged.page > 1) params.set('page', String(merged.page));
  }
  const qs = params.toString();
  return `/bao-cao?${qs}${hash ? `#${hash}` : ''}`;
}

export type DashboardUrlState = {
  preset: ReportPeriodPreset;
  from: string;
  to: string;
  grain: ReportGrain;
  channel: ReportChannelFilter;
  q?: string;
  mismatch?: boolean;
};

export function buildDashboardHref(
  base: DashboardUrlState,
  overrides: Partial<DashboardUrlState> = {},
  hash?: string,
): string {
  const merged: DashboardUrlState = { ...base, ...overrides };
  const params = new URLSearchParams();
  params.set('period', merged.preset);
  if (merged.preset === 'custom' && merged.from && merged.to) {
    params.set('from', merged.from);
    params.set('to', merged.to);
  }
  params.set('grain', merged.grain);
  if (merged.channel) params.set('channel', merged.channel);
  if (merged.q) params.set('q', merged.q);
  if (merged.mismatch) params.set('mismatch', '1');
  const qs = params.toString();
  return `/?${qs}${hash ? `#${hash}` : ''}`;
}
