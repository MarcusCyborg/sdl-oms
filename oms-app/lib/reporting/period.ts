export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const MAX_PERIOD_DAYS = 366;

export type ReportPeriodPreset =
  | 'this_week'
  | 'last_7d'
  | 'this_month'
  | 'last_month'
  | 'last_12w'
  | 'custom';

export type ReportGrain = 'day' | 'week' | 'month';
export type ReportTab = 'dieu-hanh' | 'ton-kho';
export type ReportChannelFilter = '' | 'WHOLESALE' | 'ECOMMERCE';

export type ResolvedPeriod = {
  preset: ReportPeriodPreset;
  from: string;
  to: string;
  startInclusive: Date;
  endExclusive: Date;
  isOpen: boolean;
  dayCount: number;
  label: string;
};

export type PeriodBucket = {
  key: string;
  from: string;
  to: string;
  label: string;
  fullLabel: string;
};

const vnDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const vnDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function toVnDateString(date: Date): string {
  const parts = vnDateFormatter.formatToParts(date);
  const year = parts.find(p => p.type === 'year')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function parseCalendarDate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

function splitDateParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y, month: m, day: d };
}

function fromUtcDate(utc: Date): string {
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toUtcDate(dateStr: string): Date {
  const { year, month, day } = splitDateParts(dateStr);
  return new Date(Date.UTC(year, month - 1, day));
}

export function addDays(dateStr: string, delta: number): string {
  const utc = toUtcDate(dateStr);
  utc.setUTCDate(utc.getUTCDate() + delta);
  return fromUtcDate(utc);
}

export function daysBetweenInclusive(from: string, to: string): number {
  const ms = toUtcDate(to).getTime() - toUtcDate(from).getTime();
  return Math.floor(ms / 86_400_000) + 1;
}

export function mondayOfWeek(dateStr: string): string {
  const utc = toUtcDate(dateStr);
  const dow = utc.getUTCDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  utc.setUTCDate(utc.getUTCDate() + offset);
  return fromUtcDate(utc);
}

export function lastDayOfMonth(year: number, month: number): string {
  const utc = new Date(Date.UTC(year, month, 0));
  return fromUtcDate(utc);
}

export function vnDayStartUtc(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000+07:00`);
}

export function vnNextDayStartUtc(dateStr: string): Date {
  return vnDayStartUtc(addDays(dateStr, 1));
}

export function formatVnDate(dateStr: string): string {
  const { year, month, day } = splitDateParts(dateStr);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

export function formatVnShortDate(dateStr: string): string {
  const { month, day } = splitDateParts(dateStr);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}

export function formatVnDateTime(date: Date): string {
  const parts = vnDateTimeFormatter.formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${get('hour')}:${get('minute')} ${get('day')}/${get('month')}/${get('year')}`;
}

const VALID_PRESETS = new Set<ReportPeriodPreset>([
  'this_week',
  'last_7d',
  'this_month',
  'last_month',
  'last_12w',
  'custom',
]);

function buildResolvedPeriod(
  preset: ReportPeriodPreset,
  from: string,
  to: string,
  todayVn: string,
): ResolvedPeriod {
  return {
    preset,
    from,
    to,
    startInclusive: vnDayStartUtc(from),
    endExclusive: vnNextDayStartUtc(to),
    isOpen: to === todayVn,
    dayCount: daysBetweenInclusive(from, to),
    label: `${formatVnDate(from)} – ${formatVnDate(to)}`,
  };
}

function computePresetRange(preset: Exclude<ReportPeriodPreset, 'custom'>, todayVn: string) {
  const { year, month } = splitDateParts(todayVn);
  switch (preset) {
    case 'this_week':
      return { from: mondayOfWeek(todayVn), to: todayVn };
    case 'last_7d':
      return { from: addDays(todayVn, -6), to: todayVn };
    case 'this_month':
      return { from: `${year}-${String(month).padStart(2, '0')}-01`, to: todayVn };
    case 'last_month': {
      const prevYear = month === 1 ? year - 1 : year;
      const prevMonth = month === 1 ? 12 : month - 1;
      const mm = String(prevMonth).padStart(2, '0');
      return {
        from: `${prevYear}-${mm}-01`,
        to: lastDayOfMonth(prevYear, prevMonth),
      };
    }
    case 'last_12w':
      return { from: mondayOfWeek(addDays(todayVn, -77)), to: todayVn };
  }
}

export function resolveReportPeriod(
  input: { preset?: string | null; from?: string | null; to?: string | null },
  referenceNow = new Date(),
  defaultPeriod?: { from: string; to: string } | null,
):
  | { ok: true; period: ResolvedPeriod }
  | { ok: false; error: string; fallbackPeriod: ResolvedPeriod; rawFrom: string; rawTo: string } {
  const todayVn = toVnDateString(referenceNow);
  const validDefaultCustom =
    defaultPeriod &&
    parseCalendarDate(defaultPeriod.from) &&
    parseCalendarDate(defaultPeriod.to) &&
    defaultPeriod.from <= defaultPeriod.to &&
    defaultPeriod.to <= todayVn &&
    daysBetweenInclusive(defaultPeriod.from, defaultPeriod.to) <= MAX_PERIOD_DAYS
      ? defaultPeriod
      : null;

  const defaultRange = computePresetRange('this_week', todayVn);
  const fallbackPeriod = validDefaultCustom
    ? buildResolvedPeriod('custom', validDefaultCustom.from, validDefaultCustom.to, todayVn)
    : buildResolvedPeriod('this_week', defaultRange.from, defaultRange.to, todayVn);

  const rawPreset = input.preset?.trim() || '';
  const hasFrom = Boolean(input.from?.trim());
  const hasTo = Boolean(input.to?.trim());

  if (rawPreset && !VALID_PRESETS.has(rawPreset as ReportPeriodPreset)) {
    return {
      ok: false,
      error: 'Bộ lọc kỳ báo cáo không hợp lệ. Đã dùng mặc định Tuần này.',
      fallbackPeriod,
      rawFrom: input.from?.trim() || fallbackPeriod.from,
      rawTo: input.to?.trim() || fallbackPeriod.to,
    };
  }

  const preset: ReportPeriodPreset = rawPreset
    ? (rawPreset as ReportPeriodPreset)
    : hasFrom || hasTo || validDefaultCustom
      ? 'custom'
      : 'this_week';

  if (preset !== 'custom') {
    const range = computePresetRange(preset, todayVn);
    return {
      ok: true,
      period: buildResolvedPeriod(preset, range.from, range.to, todayVn),
    };
  }

  const rawFrom = input.from?.trim() || (!hasFrom && !hasTo && validDefaultCustom ? validDefaultCustom.from : '');
  const rawTo = input.to?.trim() || (!hasFrom && !hasTo && validDefaultCustom ? validDefaultCustom.to : '');
  const from = parseCalendarDate(rawFrom);
  const to = parseCalendarDate(rawTo);

  if (!from || !to) {
    return {
      ok: false,
      error: 'Vui lòng nhập đầy đủ Từ ngày và Đến ngày đúng định dạng lịch (YYYY-MM-DD).',
      fallbackPeriod,
      rawFrom: rawFrom || fallbackPeriod.from,
      rawTo: rawTo || fallbackPeriod.to,
    };
  }
  if (from > to) {
    return {
      ok: false,
      error: `Từ ngày (${formatVnDate(from)}) phải nhỏ hơn hoặc bằng Đến ngày (${formatVnDate(to)}).`,
      fallbackPeriod,
      rawFrom,
      rawTo,
    };
  }
  if (to > todayVn) {
    return {
      ok: false,
      error: `Đến ngày (${formatVnDate(to)}) không được vượt quá hôm nay (${formatVnDate(todayVn)}).`,
      fallbackPeriod,
      rawFrom,
      rawTo,
    };
  }
  const dayCount = daysBetweenInclusive(from, to);
  if (dayCount > MAX_PERIOD_DAYS) {
    return {
      ok: false,
      error: `Khoảng thời gian báo cáo tối đa ${MAX_PERIOD_DAYS} ngày (hiện chọn ${dayCount} ngày).`,
      fallbackPeriod,
      rawFrom,
      rawTo,
    };
  }

  return {
    ok: true,
    period: buildResolvedPeriod('custom', from, to, todayVn),
  };
}

export function resolveGrain(rawGrain: string | null | undefined, dayCount: number): ReportGrain {
  if (rawGrain === 'day' || rawGrain === 'week' || rawGrain === 'month') {
    return rawGrain;
  }
  if (dayCount <= 14) return 'day';
  if (dayCount <= 92) return 'week';
  return 'month';
}

export function buildBuckets(from: string, to: string, grain: ReportGrain): PeriodBucket[] {
  const buckets: PeriodBucket[] = [];

  if (grain === 'day') {
    let cur = from;
    while (cur <= to) {
      buckets.push({
        key: cur,
        from: cur,
        to: cur,
        label: formatVnShortDate(cur),
        fullLabel: formatVnDate(cur),
      });
      cur = addDays(cur, 1);
    }
    return buckets;
  }

  if (grain === 'week') {
    let weekStart = mondayOfWeek(from);
    while (weekStart <= to) {
      const weekEnd = addDays(weekStart, 6);
      const clippedFrom = weekStart < from ? from : weekStart;
      const clippedTo = weekEnd > to ? to : weekEnd;
      buckets.push({
        key: weekStart,
        from: clippedFrom,
        to: clippedTo,
        label: `${formatVnShortDate(clippedFrom)}–${formatVnShortDate(clippedTo)}`,
        fullLabel: `Tuần ${formatVnDate(clippedFrom)} – ${formatVnDate(clippedTo)}`,
      });
      weekStart = addDays(weekStart, 7);
    }
    return buckets;
  }

  const startParts = splitDateParts(from);
  let y = startParts.year;
  let m = startParts.month;
  while (true) {
    const mm = String(m).padStart(2, '0');
    const monthStart = `${y}-${mm}-01`;
    if (monthStart > to) break;
    const monthEnd = lastDayOfMonth(y, m);
    const clippedFrom = monthStart < from ? from : monthStart;
    const clippedTo = monthEnd > to ? to : monthEnd;
    buckets.push({
      key: monthStart,
      from: clippedFrom,
      to: clippedTo,
      label: `T${mm}/${y}`,
      fullLabel: `Tháng ${mm}/${y} (${formatVnDate(clippedFrom)} – ${formatVnDate(clippedTo)})`,
    });
    if (m === 12) {
      y += 1;
      m = 1;
    } else {
      m += 1;
    }
  }
  return buckets;
}
