'use client';

import { useEffect, useState, type RefObject } from 'react';
import type { ReportGrain } from '@/lib/reporting/period';

export function niceChartMax(value: number): number {
  if (value <= 0) return 4;
  if (value <= 4) return 4;
  const rawStep = value / 4;
  const exp = Math.floor(Math.log10(rawStep));
  const base = 10 ** exp;
  const frac = rawStep / base;
  let niceFrac = 10;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 2.5 && base >= 10) niceFrac = 2.5;
  else if (frac <= 3 && base === 1) niceFrac = 3;
  else if (frac <= 5) niceFrac = 5;
  const step = niceFrac * base;
  return Math.max(4, Math.ceil(step * 4));
}

const pctFormatter = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatSharePct(pct: number): string {
  return `${pctFormatter.format(pct)}%`;
}

export function axisCaptionForGrain(grain: ReportGrain): string {
  if (grain === 'day') return 'Ngày';
  if (grain === 'month') return 'Tháng';
  return 'Tuần bắt đầu';
}

export function bucketDrillActionLabel(grain: ReportGrain): string {
  if (grain === 'day') return 'Xem đơn ngày này';
  if (grain === 'month') return 'Xem đơn tháng này';
  return 'Xem đơn tuần này';
}

export function useContainerWidth(ref: RefObject<HTMLElement | null>, fallback = 640): number {
  const [width, setWidth] = useState<number>(fallback);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) {
        setWidth(prev => (prev === next ? prev : next));
      }
    };

    update();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(() => update());
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

export type AxisLayout = {
  svgWidth: number;
  plotWidth: number;
  slotWidth: number;
  labelStep: number;
  showInlineTotals: boolean;
  needsScroll: boolean;
};

export function computeAxisLayout({
  containerWidth,
  pointCount,
  maxLabelChars,
  padLeft,
  padRight,
  minSlotWidth,
}: {
  containerWidth: number;
  pointCount: number;
  maxLabelChars: number;
  padLeft: number;
  padRight: number;
  minSlotWidth: number;
}): AxisLayout {
  const count = Math.max(1, pointCount);
  const safeContainer = Math.max(280, Math.floor(containerWidth));
  const minRequiredWidth = padLeft + padRight + count * minSlotWidth;
  const needsScroll = minRequiredWidth > safeContainer;
  const svgWidth = Math.max(safeContainer, minRequiredWidth);
  const plotWidth = svgWidth - padLeft - padRight;
  const slotWidth = plotWidth / count;
  const estimatedLabelPx = Math.max(32, maxLabelChars * 7.2 + 12);
  const labelStep = Math.max(1, Math.ceil(estimatedLabelPx / slotWidth));
  const showInlineTotals = slotWidth >= 46;

  return { svgWidth, plotWidth, slotWidth, labelStep, showInlineTotals, needsScroll };
}
