'use client';

import { ChevronDown, CircleUserRound } from 'lucide-react';
import { useEffect, useOptimistic, useTransition } from 'react';
import { switchRole } from '@/app/actions';
import { isRole, roles, type Role } from '@/lib/roles';

export function RoleSelect({ role }: { role: Role }) {
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useOptimistic(role);
  useEffect(() => {
    document.documentElement.dataset.role = selected;
  }, [selected]);
  return <form action={switchRole}><div className="role-field" aria-busy={pending}>
    <label className="sr-only" htmlFor="demo-role">Vai trò demo</label>
    <div className="role-control" data-role={selected}>
      <CircleUserRound size={16} aria-hidden="true" />
      <select id="demo-role" name="role" value={selected} onChange={event => {
        const next = event.currentTarget.value;
        if (!isRole(next)) return;
        const form = new FormData();
        form.set('role', next);
        startTransition(async () => {
          setSelected(next);
          await switchRole(form);
        });
      }}>
        {Object.entries(roles).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </div>
  </div><noscript><button type="submit">Đổi vai trò</button></noscript></form>;
}
