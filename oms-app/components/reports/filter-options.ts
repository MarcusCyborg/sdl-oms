import type { ReportChannelFilter, ReportGrain, ReportPeriodPreset } from '@/lib/reporting/period';

export const REPORT_PRESETS: Array<{ id: Exclude<ReportPeriodPreset, 'custom'>; label: string }> = [
  { id: 'this_week', label: 'Tuần này' },
  { id: 'last_7d', label: '7 ngày gần nhất' },
  { id: 'this_month', label: 'Tháng này' },
  { id: 'last_month', label: 'Tháng trước' },
  { id: 'last_12w', label: '12 tuần' },
];

export const REPORT_GRAINS: Array<{ id: ReportGrain; label: string }> = [
  { id: 'day', label: 'Theo ngày' },
  { id: 'week', label: 'Theo tuần' },
  { id: 'month', label: 'Theo tháng' },
];

export const REPORT_CHANNELS: Array<{ id: ReportChannelFilter; label: string }> = [
  { id: '', label: 'Tất cả kênh' },
  { id: 'WHOLESALE', label: 'Bán sỉ' },
  { id: 'ECOMMERCE', label: 'Đơn sàn' },
];

export type DemoPeriodShortcut = {
  from: string;
  to: string;
  grain: ReportGrain;
};
