import 'server-only';
import type { NextRequest } from 'next/server';
import { getRole } from '@/lib/session';

export type ManagerResetActor = {
  id: string;
  email: string;
};

export async function requireManagerResetActor(): Promise<
  | { ok: true; actor: ManagerResetActor }
  | { ok: false; status: 403; message: string }
> {
  const role = await getRole();
  if (role !== 'MANAGER') {
    return {
      ok: false,
      status: 403,
      message: 'Chỉ vai trò Admin/Manager mới có quyền khôi phục dữ liệu demo.',
    };
  }
  return {
    ok: true,
    actor: {
      id: 'role:MANAGER',
      email: 'Admin/Manager (demo)',
    },
  };
}

export function assertSameOriginCsrf(request: NextRequest): { ok: true } | { ok: false; message: string } {
  if (request.headers.get('x-oms-csrf') !== '1') {
    return { ok: false, message: 'Thiếu header bảo vệ CSRF (X-OMS-CSRF).' };
  }

  const rawHost = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
  const host = rawHost.split(',')[0].trim();
  if (!host) {
    return { ok: false, message: 'Không xác định được host đích.' };
  }
  const protoHeader = request.headers.get('x-forwarded-proto');
  const proto = protoHeader ? `${protoHeader.split(',')[0].trim()}:` : request.nextUrl.protocol;
  const expectedOrigin = `${proto}//${host}`.toLowerCase();

  const originHeader = request.headers.get('origin');
  const refererHeader = request.headers.get('referer');

  let callerOrigin = '';
  if (originHeader) {
    try {
      callerOrigin = new URL(originHeader).origin.toLowerCase();
    } catch {
      return { ok: false, message: 'Header Origin không hợp lệ.' };
    }
  } else if (refererHeader) {
    try {
      callerOrigin = new URL(refererHeader).origin.toLowerCase();
    } catch {
      return { ok: false, message: 'Header Referer không hợp lệ.' };
    }
  } else {
    return { ok: false, message: 'Thiếu thông tin Origin/Referer cùng nguồn.' };
  }

  if (callerOrigin !== expectedOrigin) {
    return { ok: false, message: 'Yêu cầu ghi không đúng nguồn (cross-origin bị từ chối).' };
  }
  return { ok: true };
}
