'use server';

import { cookies } from 'next/headers';
import { isRole, roleCookie } from '@/lib/roles';

export async function switchRole(form: FormData) {
  const role = form.get('role');
  if (isRole(role)) {
    (await cookies()).set(roleCookie, role, { httpOnly: true, sameSite: 'lax', path: '/' });
  }
}
