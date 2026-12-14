'use client';
import { useEffect, useState } from 'react';
import SurfaceIcon, { type SurfaceIconName } from '../../shell/SurfaceIcon';
import type { Go } from '../../shell/ShellNav';
import { spaceForTool } from '@/lib/os/shellNav';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import { Avatar } from './TeamParts';
import styles from './Teams.module.css';

/** The strip on top of a team's tool (Content, Video, Building…): whose tool it is, who works it, and the way back to the team. */
export default function ToolBanner({ moduleId, payload, go }: { moduleId: string; payload?: Record<string, string>; go: Go }) {
  const space = spaceForTool(moduleId, payload);
  const [names, setNames] = useState<Partial<Record<TeamRole, string>>>({});
  useEffect(() => {
    if (!space) return;
    let live = true;
    fetch('/api/os/teammates', { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
      .then((d: { teammates?: { role: TeamRole; name: string }[] } | null) => { if (live && d?.teammates) setNames(Object.fromEntries(d.teammates.map(m => [m.role, m.name]))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [space]);
  if (!space) return null;
  const roles = space.roles as readonly TeamRole[];
  const nameFor = (role: TeamRole) => names[role] ?? TEAM[role]?.name ?? role;
  return <div className={styles.toolBanner} style={{ ['--team' as string]: space.color }}>
    <button type="button" className={styles.toolBack} onClick={() => go.open('team-space', { space: space.id, tab: 'tools' })} title={`Back to the ${space.label} team`}>
      <span className={styles.toolIcon} style={{ background: space.color }}><SurfaceIcon name={space.id as SurfaceIconName} width={16} height={16} /></span>
      <span><b>{space.label} team</b><small>Tools</small></span>
    </button>
    <span className={styles.toolMates}>
      {roles.map(role => <button key={role} type="button" onClick={() => go.open('desk', { role })} title={`Talk to ${nameFor(role)}`}>
        <Avatar name={nameFor(role)} role={role} /><span>{nameFor(role).split(' ')[0]}</span>
      </button>)}
    </span>
  </div>;
}
