export const roles = {
  MANAGER: {
    label: 'Admin/Manager',
    title: 'Tổng quan quản trị',
    intro: 'Theo dõi kết quả bán hàng theo kỳ, xử lý phê duyệt và đối chiếu sổ kho.',
    nav: 'Tổng quan',
  },
  SALES: {
    label: 'Sales Staff',
    title: 'Tổng quan bán hàng',
    intro: 'Theo dõi đơn bán và các đơn cần xử lý.',
    nav: 'Tổng quan bán hàng',
  },
  WAREHOUSE: { label: 'Warehouse Staff', title: 'Tồn kho vật lý', intro: 'Kiểm tra lượng thực có trong kho, hàng đang về và phiếu nhập.', nav: 'Tồn vật lý' },
} as const;

export type Role = keyof typeof roles;
export const roleCookie = 'oms-demo-role';
export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && Object.hasOwn(roles, value);
}
