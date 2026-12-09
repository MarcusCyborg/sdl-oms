export const roles = {
  MANAGER: { label: 'Admin/Manager', title: 'Đối chiếu tồn kho', intro: 'Kiểm tra số dư theo SKU và lần về chứng từ ghi nhận.', nav: 'Đối chiếu tồn' },
  SALES: { label: 'Sales Staff', title: 'Catalogue bán hàng', intro: 'Tra cứu quy cách, đơn giá và số lượng còn bán được.', nav: 'Catalogue' },
  WAREHOUSE: { label: 'Warehouse Staff', title: 'Tồn kho vật lý', intro: 'Kiểm tra lượng thực có trong kho, hàng đang về và phiếu nhập.', nav: 'Tồn vật lý' },
} as const;

export type Role = keyof typeof roles;
export const roleCookie = 'oms-demo-role';
export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && Object.hasOwn(roles, value);
}
