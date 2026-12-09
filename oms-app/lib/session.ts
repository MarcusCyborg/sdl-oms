import 'server-only';
import { cookies } from 'next/headers';
import { isRole, roleCookie } from './roles';

export async function getRole() {
  const value = (await cookies()).get(roleCookie)?.value;
  return isRole(value) ? value : 'MANAGER';
}
