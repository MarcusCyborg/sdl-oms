const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const number = new Intl.NumberFormat('vi-VN');
const sharePct = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

export const currency = (amount: number | string) => money.format(Number(amount));
export const qty = (amount: number) => number.format(amount);
export const formatSharePct = (pct: number) => `${sharePct.format(pct)}%`;
export const signed = (amount: number) => (amount > 0 ? '+' : '') + qty(amount);
export const dateTime = (date: Date | string) => timestamp.format(typeof date === 'string' ? new Date(date) : date);
export const unitLabel = (unit: string) => ({ BOTTLE: 'chai', PACK: 'gói', UNIT: 'đơn vị' }[unit] ?? unit);

export function stockUnitLabel(baseUnit: string, packName: string | null) {
  const name = packName?.trim().toLocaleLowerCase('vi');
  if (baseUnit !== 'UNIT' || !name) return unitLabel(baseUnit);
  return /^(lon|ly|hộp|gói|chai|túi|hũ|cái)(?=\s|$)/u.exec(name)?.[1] ?? name;
}

export const skuUrl = (sku: string) => `/sku/${encodeURIComponent(sku)}`;
export const receiptUrl = (code: string) => `/phieu-nhap/${encodeURIComponent(code)}`;
export const poUrl = (code: string) => `/don-mua/${encodeURIComponent(code)}`;
export const poListUrl = '/don-mua';
export const poCreateUrl = '/don-mua/tao';
export function poCreateReservationShortageUrl(params: {
  orderCode: string;
  sku: string;
  lineId?: string;
}) {
  const query = new URLSearchParams({
    sku: params.sku,
    order: params.orderCode,
    reason: 'reservation-shortage',
  });
  if (params.lineId) query.set('line', params.lineId);
  return `${poCreateUrl}?${query.toString()}`;
}
export const orderUrl = (code: string) => `/don-ban/${encodeURIComponent(code)}`;
export const invoiceUrl = (code: string) => `/hoa-don/${encodeURIComponent(code)}`;
export const shipmentUrl = (code: string) => `/phieu-xuat/${encodeURIComponent(code)}`;
export const damageListUrl = '/hang-hong';
export const damageCreateUrl = '/hang-hong/tao';
export const damageUrl = (code: string) => `/hang-hong/${encodeURIComponent(code)}`;
export const returnListUrl = '/phieu-tra';
export const returnUrl = (code: string) => `/phieu-tra/${encodeURIComponent(code)}`;
export const channelLabel = (channel: string) => (channel === 'WHOLESALE' ? 'Bán sỉ' : 'Đơn sàn');
export const needsReorder = (onHand: number, quarantine: number, reorderPoint: number) => onHand - quarantine < reorderPoint;

export const bucketLabels = { ON_HAND: 'Tồn vật lý', RESERVED: 'Đã giữ', QUARANTINE: 'Cách ly', RETURNED_DAMAGED: 'Hoàn hỏng' } as const;
export const orderLabels: Record<string, string> = { DRAFT: 'Nháp', CONFIRMED: 'Đã xác nhận', PACKING: 'Đang soạn', SHIPPED: 'Đã xuất', COMPLETED: 'Hoàn tất', RETURNED: 'Đã trả', CANCELLED: 'Đã hủy' };
export const poLabels: Record<string, string> = { DRAFT: 'Nháp', PENDING_APPROVAL: 'Chờ duyệt', OPEN: 'Đang mở', PARTIALLY_RECEIVED: 'Đã nhận một phần', CLOSED: 'Đã đóng', CANCELLED: 'Đã hủy' };

export function poStatusLabel(status: string, approvedBy?: string | null, sentAt?: Date | string | null) {
  if (status === 'PENDING_APPROVAL' && approvedBy && !sentAt) {
    return 'Đã duyệt, chờ gửi';
  }
  return poLabels[status] ?? status;
}

export function poStatusVariant(status: string, approvedBy?: string | null, sentAt?: Date | string | null): 'ok' | 'warn' | 'neutral' {
  if (status === 'CLOSED' || status === 'OPEN') return 'ok';
  if (status === 'PENDING_APPROVAL') return approvedBy && !sentAt ? 'ok' : 'warn';
  if (status === 'PARTIALLY_RECEIVED') return 'warn';
  return 'neutral';
}
export const invoiceLabels: Record<string, string> = { ISSUED: 'Đã phát hành', VOID: 'Đã hủy (Void)' };
export const damageLabels: Record<string, string> = {
  QUARANTINED: 'Đang cách ly',
  WRITTEN_OFF: 'Đã duyệt hủy',
  RELEASED: 'Đã giải phóng',
};
export const returnLabels: Record<string, string> = {
  PROCESSED: 'Đã ghi nhận trả',
};
export const movementLabels: Record<string, string> = {
  STOCK_IN: 'Nhập kho',
  RESERVE: 'Giữ hàng',
  RELEASE: 'Nhả giữ',
  SHIP_OUT: 'Xuất kho',
  QUARANTINE: 'Cách ly',
  WRITE_OFF: 'Hủy hàng',
  RETURN_RESTOCK: 'Nhập lại hàng trả',
  RETURN_DAMAGED: 'Hoàn hỏng',
};
