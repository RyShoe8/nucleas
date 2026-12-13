'use client';
import { useEffect, useState } from 'react';
import SurfaceIcon, { type SurfaceIconName } from '../../shell/SurfaceIcon';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import { TEAM_SPACES } from '@/lib/os/shellNav';

export interface DeskCount { working: number; needs: number }

/** The teammates in a team space, one desk each: what they do, how busy they are, and the two things you can do. */
export default function TeamDesks({ space, counts, canManage, onGive, onNeeds }: { space: string; counts: Partial<Record<TeamRole, DeskCount>>; canManage: boolean; onGive: (role: TeamRole) => void; onNeeds: () => void }) {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => { let live = true; fetch('/api/os/teammates').then(r => r.ok ? r.json() : null).then(d => { if (live && d) setNames(Object.fromEntries(d.teammates.map((t: { role: string; name: string }) => [t.role, t.name]))); }).catch(() => {}); return () => { live = false; }; }, []);
  const found = TEAM_SPACES.find(s => s.id === space);
  if (!found) return null;
  const roles = (found.roles as readonly TeamRole[]).filter(r => TEAM[r].active || r === 'video');
  return <section aria-label={`${found.label} teammates`} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {roles.map(role => { const c = counts[role] ?? { working: 0, needs: 0 };
      return <article key={role} className="ui-card p-4 flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className="surface-icon shrink-0"><SurfaceIcon name={(['marketing','content','creative','engineering','support','operations'].includes(role) ? role : found.id) as SurfaceIconName} width={20} /></span>
          <div className="min-w-0"><h3 className="font-semibold">{names[role] ?? TEAM[role].name}</h3>{names[role] && <small className="text-text-secondary">{TEAM[role].name}</small>}<p className="text-xs text-text-secondary line-clamp-2">{TEAM[role].remit}</p></div>
        </div>
        <p className="text-sm">{c.working ? `${c.working} ${c.working === 1 ? 'assignment' : 'assignments'} in progress` : 'Free for new work'}{c.needs ? <> · <button type="button" className="underline underline-offset-2 text-amber-200" onClick={onNeeds}>{c.needs} {c.needs === 1 ? 'needs' : 'need'} you</button></> : null}</p>
        {canManage && <button type="button" className="ui-button min-h-11 self-start gap-2" onClick={() => onGive(role)}><SurfaceIcon name="plus" width={16} />Give {names[role]?.split(' ')[0] ?? TEAM[role].name} work</button>}
      </article>; })}
  </section>;
}
