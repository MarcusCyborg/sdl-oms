const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const number = new Intl.NumberFormat('vi-VN');
const timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

export const currency = (amount: number | string) => money.format(Number(amount));
export const qty = (amount: number) => number.format(amount);
export const signed = (amount: number) => (amount > 0 ? '+' : '') + qty(amount);
export const dateTime = (date: Date) => timestamp.format(date);
export const unitLabel = (unit: string) => ({ BOTTLE: 'chai', PACK: 'gói', UNIT: 'đơn vị' }[unit] ?? unit);
export const skuUrl = (sku: string) => `/sku/${encodeURIComponent(sku)}`;
export const receiptUrl = (code: string) => `/phieu-nhap/${encodeURIComponent(code)}`;
export const poUrl = (code: string) => `/don-mua/${encodeURIComponent(code)}`;
export const orderUrl = (code: string) => `/don-ban/${encodeURIComponent(code)}`;
export const invoiceUrl = (code: string) => `/hoa-don/${encodeURIComponent(code)}`;
export const shipmentUrl = (code: string) => `/phieu-xuat/${encodeURIComponent(code)}`;
export const channelLabel = (channel: string) => (channel === 'WHOLESALE' ? 'Bán sỉ' : 'Đơn sàn');
export const needsReorder = (onHand: number, quarantine: number, reorderPoint: number) => onHand - quarantine < reorderPoint;

export const bucketLabels = { ON_HAND: 'Tồn vật lý', RESERVED: 'Đã giữ', QUARANTINE: 'Cách ly', RETURNED_DAMAGED: 'Hoàn hỏng' } as const;
export const orderLabels: Record<string, string> = { DRAFT: 'Nháp', CONFIRMED: 'Đã xác nhận', PACKING: 'Đang soạn', SHIPPED: 'Đã xuất', COMPLETED: 'Hoàn tất', RETURNED: 'Đã trả', CANCELLED: 'Đã hủy' };
export const poLabels: Record<string, string> = { DRAFT: 'Nháp', PENDING_APPROVAL: 'Chờ duyệt', OPEN: 'Đang mở', PARTIALLY_RECEIVED: 'Đã nhận một phần', CLOSED: 'Đã đóng', CANCELLED: 'Đã hủy' };
export const invoiceLabels: Record<string, string> = { ISSUED: 'Đã phát hành', VOID: 'Đã hủy (Void)' };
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
