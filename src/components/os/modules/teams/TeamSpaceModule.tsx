'use client';
import { useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import SurfaceIcon, { type SurfaceIconName } from '../../shell/SurfaceIcon';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import { TEAM_SPACES, teamSpacePayload, type TeamSpaceId } from '@/lib/os/shellNav';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import type { ModuleRenderContext } from '@/lib/os/types';
import { workHeading } from '../jobs/JobPrimitives';
import TeamChatView, { post, useTeamChat } from '../comms/TeamChat';
import { attentionFor, firstName, jobLine, jobsFor, money, nameOf, useTeamWork } from './useTeamWork';
import { Avatar, RequestCard } from './TeamParts';
import styles from './Teams.module.css';

type Tab = 'overview' | 'discussion' | 'tools' | 'manage';

/** A team's home: its teammates, the work across every company, what waits on you, its chat, its tools and its settings. */
export default function TeamSpaceModule({ payload }: Partial<ModuleRenderContext>) {
  const space = TEAM_SPACES.find(s => s.id === payload?.space) ?? TEAM_SPACES[0];
  return <TeamSpace key={`${space.id}:${payload?.tab ?? 'overview'}`} id={space.id} initialTab={(['overview', 'discussion', 'tools', 'manage'] as const).find(t => t === payload?.tab) ?? 'overview'} />;
}

function TeamSpace({ id, initialTab }: { id: TeamSpaceId; initialTab: Tab }) {
  const space = TEAM_SPACES.find(s => s.id === id)!;
  const wm = useWindowManager(), auth = useOsAuth();
  const admin = auth.isAdmin || auth.role === 'Administrator', canManage = admin || auth.isManagerOrAdmin;
  const { jobs, mates, attention, error } = useTeamWork();
  const [tab, setTab] = useState<Tab>(initialTab);
  const roles = (space.roles as readonly TeamRole[]).filter(r => TEAM[r].active);
  const work = jobsFor(jobs, roles);
  const names = roles.map(r => nameOf(mates, r));
  const waiting = attentionFor(attention, work, names);
  const spent = work.reduce((n, j) => n + j.spentThisMonthMicros, 0), budget = work.reduce((n, j) => n + j.monthlyBudgetMicros, 0);
  const companies = [...new Set(work.map(j => j.companyId))].map(cid => ({ id: cid, name: work.find(j => j.companyId === cid)!.companyName, jobs: work.filter(j => j.companyId === cid) }));
  const openDesk = (role: string, jobId?: string) => wm.open('desk', { payload: { role, ...(jobId ? { jobId } : {}) } });
  const give = (role: string) => wm.open('desk', { payload: { role, create: '1' } });
  const meet = () => wm.open('comms', { payload: { view: 'team', roomTopic: `${space.label} team meeting`, teammateRoles: roles.join(',') } });

  return <div className={styles.page}>
    <header className={styles.head}>
      <span className={styles.tile} style={{ background: space.color }}><SurfaceIcon name={space.id as SurfaceIconName} width={22} height={22} /></span>
      <h1>{space.label}</h1><p>{space.about}</p>
      <span className={styles.spacer} />
      <button type="button" className={styles.btn} onClick={() => wm.open('office')}><SurfaceIcon name="overview" width={17} />See in office</button>
      <button type="button" className={`${styles.btn} ${styles.pri}`} onClick={meet}><SurfaceIcon name="recording" width={17} />Start meeting</button>
    </header>

    <div className={styles.mates} aria-label={`${space.label} teammates`}>
      {roles.map(role => {
        const mine = work.filter(j => jobLine(j).role === role), now = mine[0], name = nameOf(mates, role);
        const needs = attentionFor(attention, mine, [name]).length;
        return <button key={role} type="button" className={styles.mate} onClick={() => openDesk(role)}>
          <Avatar name={name} role={role} need={needs > 0} />
          <span className="min-w-0"><strong>{name}</strong><span className={styles.badge} data-tone={needs ? 'need' : undefined}>{needs ? 'Needs you' : now && jobLine(now).running ? 'Working' : TEAM[role].name}</span>
            <small>{now ? workHeading(now) : 'Free for new work'}</small></span>
        </button>;
      })}
    </div>

    <div className={styles.tabs} role="tablist" aria-label={`${space.label} sections`}>
      {(['overview', 'discussion', 'tools', 'manage'] as const).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
    </div>
    {error && <ErrorMessage>{error}</ErrorMessage>}

    {tab === 'overview' && <>
      <div className={styles.stats}>
        <div className={`${styles.card} ${styles.stat}`}><b>{jobs ? work.length : '…'}</b><span>pieces of work across {companies.length} {companies.length === 1 ? 'company' : 'companies'}</span></div>
        <div className={`${styles.card} ${styles.stat}`}><b>{waiting.length}</b><span>waiting on you</span></div>
        <div className={`${styles.card} ${styles.stat}`}><b>{money(spent)}</b><span>AI spend this month{budget ? `, of ${money(budget)} budget` : ''}</span></div>
      </div>
      <div className={styles.cols}>
        <section><h2 className={styles.colHead}>In progress</h2>
          <div className={styles.stack}>
            {jobs && !companies.length && <div className={`${styles.card} ${styles.empty}`}>Nothing in progress. {canManage && <button type="button" className="underline" onClick={() => give(roles[0])}>Give {firstName(nameOf(mates, roles[0]))} work</button>}</div>}
            {!jobs && !error && <div className={`${styles.card} ${styles.empty}`} role="status">Loading work…</div>}
            {companies.map(c => <div key={c.id} className={`${styles.card} ${styles.group}`}>
              <header><span className={styles.dot} style={{ background: space.color }} /><button type="button" onClick={() => wm.open('company', { payload: { companyId: c.id, companyName: c.name } })}>{c.name}</button></header>
              {c.jobs.map(j => { const line = jobLine(j, { separateGoal: true }), name = j.ownerName || nameOf(mates, line.role); return <div key={j.id} className={styles.row}>
                <Avatar name={name} role={line.role} need={line.state.tone === 'attention'} />
                <div className="min-w-0">
                  <strong>{workHeading(j)}</strong>
                  <div className="flex flex-wrap items-center gap-y-1">
                    <small>{name} · {line.step ?? line.state.label}</small>
                    {line.goal && <span className={`${styles.badge} tabular-nums`}>{line.goal}</span>}
                  </div>
                </div>
                <button type="button" className={`${styles.btn} ${styles.sm}`} onClick={() => wm.open('desk', { payload: { role: line.role, companyId: j.companyId, companyName: j.companyName, employeeName: j.ownerName || name, jobId: j.id, ...(j.assignedMemberId ? { assignedMemberId: j.assignedMemberId } : {}) } })}>Open</button>
                {line.percent !== null && <div className={styles.bar}><i style={{ width: `${Math.max(4, line.percent)}%` }} /></div>}
              </div>; })}
            </div>)}
          </div>
        </section>
        <section><h2 className={styles.colHead}>Needs you {waiting.length > 0 && <span className={styles.count}>{waiting.length}</span>}</h2>
          <div className={styles.stack}>
            {waiting.length ? waiting.map(i => <RequestCard key={i.id} item={i} role={jobs?.find(j => j.id === i.payload.jobId) ? jobLine(jobs.find(j => j.id === i.payload.jobId)!).role : roles[0]} />)
              : <div className={`${styles.card} ${styles.empty}`}>Nothing waits on you here.</div>}
          </div>
        </section>
      </div>
    </>}

    {tab === 'discussion' && <Discussion id={id} label={space.label} />}

    {tab === 'tools' && <div className={styles.tools}>
      {space.tools.map(m => ModuleRegistry.get(m)).filter(m => m && (m.permissions === 'admin' ? admin : m.permissions === 'manager' ? canManage : true)).map(m => <button key={m!.id} type="button" className={`${styles.card} ${styles.tool}`} onClick={() => wm.open(m!.id, { payload: { space: id } })}><strong>{m!.title}</strong><span>Open {m!.title}</span></button>)}
      <button type="button" className={`${styles.card} ${styles.tool}`} onClick={() => wm.open('work', { payload: teamSpacePayload(id) })}><strong>All {space.label.toLowerCase()} work</strong><span>The full list, history and every setting</span></button>
      <button type="button" className={`${styles.card} ${styles.tool}`} onClick={() => wm.open('work', { payload: { view: 'review' } })}><strong>Everything that needs you</strong><span>Across every team and company</span></button>
    </div>}

    {tab === 'manage' && <div className={styles.stack}>
      {roles.map(role => { const name = nameOf(mates, role); return <div key={role} className={`${styles.card} ${styles.req}`}>
        <div className="flex flex-wrap items-center gap-3"><Avatar name={name} role={role} size="lg" /><div className="min-w-0"><h3 style={{ fontSize: 18 }}>{name}</h3><p>{TEAM[role].name} · one teammate for every company</p></div>
          <span className={styles.spacer} />
          {admin && <button type="button" className={`${styles.btn} ${styles.sm}`} onClick={() => wm.open('settings')}>Rename or change look</button>}
          {canManage && <button type="button" className={`${styles.btn} ${styles.sm}`} onClick={() => give(role)}><SurfaceIcon name="plus" width={15} />Give work</button>}
          <button type="button" className={`${styles.btn} ${styles.sm} ${styles.pri}`} onClick={() => openDesk(role)}>Open desk</button></div>
        <p><strong>What {firstName(name)} does:</strong> {TEAM[role].remit}</p>
        <p><strong>How {firstName(name)} works:</strong> {TEAM[role].process}</p>
      </div>; })}
      <p className={styles.note}>Review settings, schedules and budgets are set on each piece of work. Open it from Overview, or from All {space.label.toLowerCase()} work in Tools.</p>
    </div>}
  </div>;
}

/** The team's own channel in team chat, created the first time someone opens it. */
function Discussion({ id, label }: { id: TeamSpaceId; label: string }) {
  const data = useTeamChat();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const channel = data?.channels.find(c => c.kind === 'channel' && c.name === id);
  if (!data) return <p role="status" className={styles.empty}>Loading the {label} channel…</p>;
  if (!channel) return <div className={`${styles.card} ${styles.empty}`}>
    <p>The {label} team has no channel yet. Talk about this team&apos;s work with everyone in one place.</p>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    <button type="button" className={`${styles.btn} ${styles.pri} mt-3`} disabled={busy} onClick={() => { setBusy(true); void post('/api/os/comms/team', { name: id, topic: `${label} team` }).catch(e => setError(e instanceof Error ? e.message : 'Try again.')).finally(() => setBusy(false)); }}>Start the #{id} channel</button>
  </div>;
  return <div className={`${styles.card} ${styles.chat}`}><TeamChatView data={data} channelId={channel.id} onOpen={() => undefined} /></div>;
}
