import { unitLabel } from '../format.ts';

export type CsvInventoryLedgerRow = {
  sku: string;
  name: string;
  base_unit: string;
  is_active: boolean;
  opening_h: number;
  stock_in: number;
  return_restock: number;
  ship_out: number;
  write_off: number;
  closing_h: number;
};

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export function sanitizeCsvText(value: string): string {
  const trimmed = value.trimStart();
  if (FORMULA_PREFIX_RE.test(value) || FORMULA_PREFIX_RE.test(trimmed)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(value: string | number, isText: boolean): string {
  const raw = isText ? sanitizeCsvText(String(value)) : String(value);
  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replaceAll('"', '""')}"`;
  }
  return raw;
}

export function buildInventoryLedgerCsv(
  period: { from: string; to: string },
  rows: CsvInventoryLedgerRow[],
): string {
  const header = [
    'Từ ngày',
    'Đến ngày',
    'SKU',
    'Tên sản phẩm',
    'Trạng thái SKU',
    'ĐVT',
    'H đầu kỳ',
    'Nhập mua',
    'Hoàn tốt',
    'Xuất bán',
    'Hủy hỏng tại kho',
    'H cuối kỳ',
  ].map(cell => escapeCsvCell(cell, false));

  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(
      [
        escapeCsvCell(period.from, true),
        escapeCsvCell(period.to, true),
        escapeCsvCell(row.sku, true),
        escapeCsvCell(row.name, true),
        escapeCsvCell(row.is_active ? 'Đang bán' : 'Ngừng bán', true),
        escapeCsvCell(unitLabel(row.base_unit), true),
        escapeCsvCell(row.opening_h, false),
        escapeCsvCell(row.stock_in, false),
        escapeCsvCell(row.return_restock, false),
        escapeCsvCell(row.ship_out, false),
        escapeCsvCell(row.write_off, false),
        escapeCsvCell(row.closing_h, false),
      ].join(','),
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
