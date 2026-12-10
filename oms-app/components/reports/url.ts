import type {
  ReportChannelFilter,
  ReportGrain,
  ReportPeriodPreset,
  ReportTab,
  ResolvedPeriod,
} from '@/lib/reporting/period';
import type { ReportDrilldownMetric } from '@/lib/reporting/queries';

export const VALID_REPORT_METRICS = new Set<ReportDrilldownMetric>([
  'so',
  'invoice',
  'gr',
  'shp',
  'returns',
  'damage',
  'flow_in',
  'flow_out',
]);

export type ReportUrlState = {
  tab: ReportTab;
  preset: ReportPeriodPreset;
  from: string;
  to: string;
  grain: ReportGrain;
  channel: ReportChannelFilter;
  flowUnit: string;
  flowSku: string;
  metric?: ReportDrilldownMetric;
  drillFrom?: string;
  drillTo?: string;
  drillChannel?: ReportChannelFilter;
  drillPage?: number;
  q?: string;
  unit?: string;
  showZero?: boolean;
  page?: number;
};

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

export function buildReportHref(
  base: ReportUrlState,
  overrides: Partial<ReportUrlState> = {},
  hash?: string,
): string {
  const merged: ReportUrlState = { ...base, ...overrides };
  const params = new URLSearchParams();
  params.set('tab', merged.tab);
  params.set('period', merged.preset);
  if (merged.preset === 'custom' && merged.from && merged.to) {
    params.set('from', merged.from);
    params.set('to', merged.to);
  }

  if (merged.tab === 'ton-kho') {
    if (merged.q) params.set('q', merged.q);
    if (merged.unit) params.set('unit', merged.unit);
    if (merged.showZero) params.set('showZero', '1');
    if (merged.page && merged.page > 1) params.set('page', String(merged.page));
  } else if (merged.tab === 'luong-kho') {
    params.set('grain', merged.grain);
    if (merged.flowSku) {
      params.set('flowSku', merged.flowSku);
    } else if (merged.flowUnit) {
      params.set('flowUnit', merged.flowUnit);
    }
  } else {
    const metric = merged.metric ?? 'so';
    params.set('metric', metric);
    if (merged.channel) params.set('channel', merged.channel);
    if (merged.drillFrom) params.set('drillFrom', merged.drillFrom);
    if (merged.drillTo) params.set('drillTo', merged.drillTo);
    if (merged.drillChannel) params.set('drillChannel', merged.drillChannel);
    if (merged.drillPage && merged.drillPage > 1) params.set('drillPage', String(merged.drillPage));
    if (metric === 'flow_in' || metric === 'flow_out') {
      if (merged.flowSku) {
        params.set('flowSku', merged.flowSku);
      } else if (merged.flowUnit) {
        params.set('flowUnit', merged.flowUnit);
      }
    }
  }

  const qs = params.toString();
  return `/bao-cao?${qs}${hash ? `#${hash}` : ''}`;
}

function strParam(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export type ResolvedReportsRoute =
  | { kind: 'redirect-dashboard'; href: string }
  | { kind: 'render'; tab: ReportTab; metric?: ReportDrilldownMetric };

export function resolveReportsRoute(
  params: Record<string, string | string[] | undefined>,
  period: ResolvedPeriod,
  grain: ReportGrain,
  channel: ReportChannelFilter,
): ResolvedReportsRoute {
  const rawTab = strParam(params.tab);
  const rawChart = strParam(params.chart);
  const rawMetric = strParam(params.metric);
  const validMetric = VALID_REPORT_METRICS.has(rawMetric as ReportDrilldownMetric)
    ? (rawMetric as ReportDrilldownMetric)
    : undefined;

  if (rawTab === 'ton-kho') {
    return { kind: 'render', tab: 'ton-kho' };
  }
  if (rawTab === 'chung-tu') {
    return { kind: 'render', tab: 'chung-tu', metric: validMetric ?? 'so' };
  }
  if (validMetric) {
    return { kind: 'render', tab: 'chung-tu', metric: validMetric };
  }
  if (rawTab === 'luong-kho' || rawChart === 'flow') {
    return { kind: 'render', tab: 'luong-kho' };
  }
  if (rawTab === 'dieu-hanh' || rawChart === 'orders') {
    return {
      kind: 'redirect-dashboard',
      href: buildDashboardHref({
        preset: period.preset,
        from: period.from,
        to: period.to,
        grain,
        channel,
      }),
    };
  }
  return { kind: 'render', tab: 'ton-kho' };
}
