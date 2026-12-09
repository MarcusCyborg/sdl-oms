export function demoDbName(env = process.env) {
  const name = env.OMS_DEMO_12W_DB ?? 'oms_sdl_demo_12w';
  if (!/^oms_sdl_demo_12w(?:_[a-z0-9_]+)?$/.test(name) || name.length > 63) {
    throw new Error('Tên DB phải là oms_sdl_demo_12w hoặc bắt đầu bằng oms_sdl_demo_12w_.');
  }
  return name;
}

export function checkedDemoUrl(raw, name = demoDbName()) {
  const url = new URL(raw);
  if (!['postgresql:', 'postgres:'].includes(url.protocol) ||
      !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/' + name || url.href.includes('?') || url.href.includes('#')) {
    throw new Error('URL PostgreSQL phải trỏ tới đúng DB demo 12 tuần trên máy local, không kèm tùy chọn.');
  }
  return url;
}
