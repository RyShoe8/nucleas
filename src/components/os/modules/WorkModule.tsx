'use client';
import SurfaceIcon from '../shell/SurfaceIcon';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import NeedsMe from './workspace/NeedsMe';
import { useEffect, useState } from 'react';
import type { ModuleRenderContext } from '@/lib/os/types';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { TEAM, TEAM_ROLES, teamRoleFor, type TeamRole } from '@/lib/companies/teamRoles';
import { workHeading, workCadence } from './jobs/JobPrimitives';
import type { JobView } from './workspace/workTypes';
import { queueFor } from './jobs/workQueue';
import { workState } from '@/lib/work/presentation';
import { useActivity } from './jobs/ActivityList';
import WorkspaceNavigation from './workspace/WorkspaceNavigation';
import TeamDesks, { type DeskCount } from './workspace/TeamDesks';
import { TEAM_SPACES } from '@/lib/os/shellNav';
import RetainedSection from './workspace/RetainedSection';
import WorkDetail from './workspace/WorkDetail';
import {takeRequest} from '@/lib/work/delegation';
import GiveWork from './workspace/GiveWork';
import ResponsibilityDetail, { useResponsibilities, responsibilityNeedsYou } from './workspace/Responsibilities';
import type { WorkDraft } from '@/lib/work/drafts';
import { useVoiceWorkspace } from '../voice/VoiceWorkspace';
import { roleMatches } from '@/lib/os/shellNav';

type Focus = { id: string; runId?: string; deliveryId?: string; opportunityId?: string };
/** The Work window lists every company. A link to one job or responsibility opens it there, so Back returns to all work
 *  rather than to a list narrowed to that item's company. Company windows embed Work with their own scope. */
function workWindowPayload(payload: Record<string, string> | undefined) {
    if (!payload?.jobId && !payload?.responsibilityId) return payload;
    const { companyId: _companyId, companyName: _companyName, role: _role, assignedMemberId: _member, ownerKind: _ownerKind, ...item } = payload;
    return item;
}
/** Needs-you and activity links that point at Work content open in place instead of in another window. */
function workItemIn(moduleId: string, payload: Record<string, string> = {}): Focus | { responsibilityId: string } | null {
    const isWork = moduleId === 'work' || (moduleId === 'company' && payload.section === 'work');
    if (!isWork) return null;
    if (payload.jobId) return { id: payload.jobId, runId: payload.runId, deliveryId: payload.deliveryId, opportunityId: payload.opportunityId };
    return payload.responsibilityId ? { responsibilityId: payload.responsibilityId } : null;
}
export default function WorkModule({ payload: requested, embedded = false }: Partial<ModuleRenderContext> & { embedded?: boolean }) {
    const payload = embedded ? requested : workWindowPayload(requested);
    return <WorkspaceNavigation companyId={payload?.companyId} companyName={payload?.companyName}><WorkContent key={payload?.companyId ?? 'all'} payload={payload} embedded={embedded} /></WorkspaceNavigation>;
}
function WorkContent({ payload, embedded }: Pick<Partial<ModuleRenderContext>, 'payload'> & { embedded: boolean }) {
    useVoiceWorkspace({ moduleId: 'work', companyId: payload?.companyId ?? '', companyName: payload?.companyName }, 20);
    const wm = useWindowManager(), auth = useOsAuth();
    const canManage = auth.isAdmin || auth.isManagerOrAdmin;
    const initial = payload?.jobId ? { id: payload.jobId, runId: payload.runId, deliveryId: payload.deliveryId, opportunityId: payload.opportunityId } : undefined;
    const [jobs, setJobs] = useState<JobView[] | null>(null), [error, setError] = useState('');
    const [query, setQuery] = useState(''), [view, setView] = useState(payload?.view === 'history' ? 'history' : payload?.view === 'review' ? 'review' : 'active'), [creating, setCreating] = useState(payload?.create === '1');
    const [selected, setSelected] = useState<Focus | undefined>(initial), [responsibilityId, setResponsibilityId] = useState(payload?.responsibilityId);
    const [visitedJobs, setVisitedJobs] = useState<Focus[]>(initial ? [initial] : []), [visitedResponsibilities, setVisitedResponsibilities] = useState<string[]>(payload?.responsibilityId ? [payload.responsibilityId] : []);
    const [revision, setRevision] = useState(0), [createSession, setCreateSession] = useState(0), [draft, setDraft] = useState<WorkDraft>();
    const [createRole, setCreateRole] = useState<TeamRole>();
    const listVisible = !selected && !responsibilityId && !creating;
    // Work changed while it is open leaves Needs me at once; the next list fetch decides if it comes back.
    const [changedAt, setChangedAt] = useState<Record<string, number>>({});
    const openKey = selected ? 'job:' + selected.id : responsibilityId ? 'responsibility:' + responsibilityId : '';
    useEffect(() => {
        if (!openKey) return;
        const mark = () => setChangedAt(old => ({ ...old, [openKey]: Date.now() }));
        window.addEventListener('nucleas:jobs-changed', mark);
        return () => window.removeEventListener('nucleas:jobs-changed', mark);
    }, [openKey]);
    const activity = useActivity(revision, listVisible && view !== 'review');
    const responsibilities = useResponsibilities(payload?.companyId, view === 'history', revision, listVisible && view !== 'review');
    const keyOf = (f: Focus) => [f.id, f.runId, f.deliveryId, f.opportunityId].join(':');
    const openJob = (f: Focus) => { setVisitedJobs(old => old.some(j => keyOf(j) === keyOf(f)) ? old : [...old, f]); setSelected(f); setCreating(false); };
    const openResponsibility = (id: string) => { setVisitedResponsibilities(old => old.includes(id) ? old : [...old, id]); setResponsibilityId(id); setSelected(undefined); setCreating(false); };
    const routeKey = [payload?.view, payload?.navigationKey, payload?.jobId, payload?.runId, payload?.deliveryId, payload?.opportunityId, payload?.responsibilityId, payload?.create, payload?.draftTurnId].join(':');
    const [previousRoute, setPreviousRoute] = useState(routeKey);
    if (previousRoute !== routeKey) {
        setPreviousRoute(routeKey);
        if (payload?.view === 'review') setQuery('');
        setView(payload?.view ?? (initial || payload?.responsibilityId ? view : 'active'));
        setResponsibilityId(payload?.responsibilityId);
        if (initial) openJob(initial);
        else if (payload?.responsibilityId) openResponsibility(payload.responsibilityId);
        else { setSelected(undefined); setCreating(payload?.create === '1'); }
    }
    const openTarget = (moduleId: string, target?: Record<string, string>) => {
        const item = workItemIn(moduleId, target);
        if (!item) wm.open(moduleId, target ? { payload: target } : undefined);
        else if ('responsibilityId' in item) openResponsibility(item.responsibilityId);
        else openJob(item);
    };
    const back = () => { if (selected && responsibilityId) setSelected(undefined); else { setSelected(undefined); setResponsibilityId(undefined); } setRevision(n => n + 1); };
    useEffect(() => {
        if (!creating || !payload?.draftTurnId) return;
        const c = new AbortController(); void fetch('/api/os/work/draft?id=' + payload.draftTurnId, { signal: c.signal }).then(async r => { const b = await r.json(); if (!r.ok) throw Error(b.error); return b.draft; }).then(d => { if (!c.signal.aborted) setDraft(d); }).catch(e => { if (!c.signal.aborted) setError(e.message); }); return () => c.abort();
    }, [creating, payload?.draftTurnId]);
    useEffect(() => {
        if (!listVisible || view === 'review') return;
        const c = new AbortController();
        const load = async () => { try { const params = new URLSearchParams({ all: view === 'history' ? '1' : '0', ...(payload?.companyId ? { companyId: payload.companyId } : {}) }); const res = await fetch(`/api/os/jobs?${params}`, { signal: c.signal, cache: 'no-store' }); const b = await res.json(); if (!res.ok) throw Error(b.error ?? 'Could not load work.'); if (!c.signal.aborted) { setJobs(b.jobs); setError(''); } } catch (e) { if (!c.signal.aborted) setError((e as Error).message); } };
        void load(); const stop = visibleInterval(() => void load(), 30_000); window.addEventListener('nucleas:jobs-changed', load); return () => { c.abort(); stop(); window.removeEventListener('nucleas:jobs-changed', load); };
    }, [payload?.companyId, view, listVisible, revision]);
    const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase());
    const memberMatches = (id: string | undefined, role: string) => roleMatches(payload?.role, role) && (!payload?.assignedMemberId || id === payload.assignedMemberId || (!id && payload.ownerKind !== 'additional'));
    const rows = [
        ...(jobs ?? []).filter(j => !j.responsibilityId && memberMatches(j.assignedMemberId, teamRoleFor(j))).map(j => ({ key: 'job:' + j.id, companyId: j.companyId, company: j.companyName, title: workHeading(j), detail: `${j.ownerName ?? TEAM[teamRoleFor(j)].name} · ${workCadence(j)}`, state: j.attentionDismissed ? 'Dismissed until next run' : workState(j).label, needs: !j.attentionDismissed && (queueFor(j).length > 0 || workState(j).tone === 'attention'), closed: ['done', 'archived', 'rejected'].includes(j.status), completed: j.status === 'done', open: () => wm.open('desk', { payload: { role: teamRoleFor(j), companyId: j.companyId, companyName: j.companyName, jobId: j.id, ...(j.ownerName ? { employeeName: j.ownerName } : {}), ...(j.assignedMemberId ? { assignedMemberId: j.assignedMemberId } : {}) } }) })),
        ...responsibilities.rows.filter(r => memberMatches(r.agreement.assignedMemberId, r.agreement.role)).map(r => ({ key: 'responsibility:' + r.id, companyId: r.companyId, company: r.companyName, title: r.agreement.outcome, detail: `${TEAM[r.agreement.role].name} · Ongoing · ${r.targets.filter(t => t.status === 'current').length}/${r.targets.length} pages meet the standard`, state: r.error ? 'Blocked' : r.status === 'proposed' ? 'Confirm approach' : r.targets.some(t => t.status === 'review') ? 'Needs review' : r.status === 'active' ? 'Work enabled' : r.status === 'monitoring' ? 'Monitoring' : r.status, needs: responsibilityNeedsYou(r), closed: r.status === 'archived', completed: false, open: () => wm.open('desk', { payload: { role: r.agreement.role, companyId: r.companyId, companyName: r.companyName, responsibilityId: r.id, ...(r.agreement.assignedMemberId ? { assignedMemberId: r.agreement.assignedMemberId } : {}) } }) })),
        ...(activity?.items ?? []).filter(i => (!payload?.companyId || i.companyId === payload.companyId) && memberMatches(i.assignedMemberId, i.teamRole ?? '') && !(i.kind === 'overview' && jobs?.some(j => j.id === i.open.payload?.jobId))).map(i => ({ key: 'activity:' + i.id, companyId: i.companyId ?? 'organization', company: i.companyName ?? 'Organization', title: i.title, detail: i.detail, state: i.status, needs: ['you', 'failed'].includes(i.group), closed: !['you', 'failed', 'working', 'set'].includes(i.group), completed: false, open: () => openTarget(i.open.window, i.open.payload) })),
    ].filter(r => matches(`${r.title} ${r.company} ${r.detail}`) && (view === 'history' || !r.closed || r.completed) && (view !== 'review' || r.needs));
    const space = TEAM_SPACES.find(s => s.id === payload?.space);
    const deskCounts: Partial<Record<TeamRole, DeskCount>> = {};
    for (const j of jobs ?? []) { if (j.responsibilityId) continue; const role = teamRoleFor(j), state = workState(j); const c = deskCounts[role] ??= { working: 0, needs: 0 }; if (!j.attentionDismissed && state.tone === 'attention') c.needs++; else if (state.tone === 'working') c.working++; }
    const companies = [...new Set(rows.map(r => r.companyId))].map(id => ({ id, name: rows.find(r => r.companyId === id)!.company, rows: rows.filter(r => r.companyId === id).sort((a,b) => Number(b.needs) - Number(a.needs)) })).sort((a,b) => Number(b.rows.some(r => r.needs)) - Number(a.rows.some(r => r.needs)) || a.name.localeCompare(b.name));
    const reviewing = view === 'review';
    return <div className={embedded ? "min-w-0" : "h-full min-h-0"}>
        <RetainedSection active={listVisible}><div className={`${embedded ? "" : "h-full overflow-y-auto"} work-home p-4 sm:p-6 space-y-5`}>
            <header className="work-heading"><div><h2>{reviewing ? 'Needs you' : space ? `${space.label} team` : payload?.companyName ? `${payload.companyName} · Work` : 'Work'}</h2>{!reviewing && <p>{space ? `Every company's ${space.label.toLowerCase()} work in one place. Give work, review results, decide what happens next.` : 'Choose a job to see its latest result.'}</p>}</div>{!reviewing && canManage && <button className="ui-button-primary gap-2" onClick={() => { setCreateRole(undefined); setCreateSession(n => n + 1); setCreating(true); }}><SurfaceIcon name="plus" width={17} />Give work</button>}</header>
            {space && view !== 'review' && <TeamDesks space={space.id} counts={deskCounts} canManage={canManage} onGive={role => { setCreateRole(role); setCreateSession(n => n + 1); setCreating(true); }} onNeeds={() => setView('review')} />}
            <div className="work-toolbar"><div className="work-search"><SurfaceIcon name="search" width={17} /><input className="ui-control" type="search" aria-label="Find work" placeholder="Search work…" value={query} onChange={e => setQuery(e.target.value)} /></div><nav className="surface-segments" aria-label="Work view">{[['active','Current'],['review','Needs you'],['history','History']].map(([key,label])=><button key={key} type="button" aria-pressed={view === key} onClick={() => { if(view!==key) { setView(key); setJobs(null); } }}>{label}</button>)}</nav></div>
            {view === 'review' ? <NeedsMe companyId={payload?.companyId} query={query} changedAt={changedAt} role={payload?.role} assignedMemberId={payload?.assignedMemberId} onOpen={item => openTarget(item.moduleId, item.payload)}/> : <>            {(error || responsibilities.error || activity?.error) && <ErrorMessage className="text-amber-300">{error || responsibilities.error || activity?.error}</ErrorMessage>}
            {!jobs && !error && <p>Loading work…</p>}{jobs && jobs.length >= 200 && <p className="text-sm text-amber-300">Showing the latest 200 assignments. Open a company to narrow the scope.</p>}
            {companies.map(c => <details key={c.id} open={Boolean(payload?.companyId || c.rows.some(r => r.needs))} className="work-group"><summary>{c.name}<span>{c.rows.filter(r => !r.closed).length} active{c.rows.some(r => r.needs) ? ` · ${c.rows.filter(r => r.needs).length} need you` : ''}</span></summary><ul>{c.rows.map(r => <li key={r.key}><button className="work-row" data-needs={r.needs} onClick={r.open}><span className="surface-icon"><SurfaceIcon name={r.needs ? 'evidence' : 'work'} width={17} /></span><span className="work-row-copy"><strong>{r.title}</strong><small>{r.detail}</small></span><span className="work-row-state">{r.state}<SurfaceIcon name="chevron" width={15} /></span></button></li>)}</ul></details>)}
            {jobs && !companies.length && !error && <p className="text-sm text-text-secondary">{view === 'review' ? 'Nothing needs your decision in this view.' : 'No work matches this view.'}</p>}
            <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Specialist tools</summary><div className="mt-3 flex flex-wrap gap-2">{[['marketing', 'Publishing setup', ''], ['content', 'Article editor', ''], ['content', 'Game integrator', 'games'], ['building', 'Code & design', '']].map(([id,label,tab]) => <button key={label} className="ui-button" onClick={() => wm.open(id,{payload:{...(tab ? {tab} : {}),...(payload?.companyId ? {companyId:payload.companyId,companyName:payload.companyName??''}: {})}})}>{label}</button>)}</div></details>
</>}
        </div></RetainedSection>
        <RetainedSection active={creating}><div className={`${embedded ? "" : "h-full overflow-y-auto"} p-4 sm:p-5`}>{payload?.draftTurnId && !draft ? <div className="space-y-3"><p role={error ? 'alert' : 'status'}>{error || 'Loading work agreement…'}</p><button className="ui-button" onClick={() => setCreating(false)}>Back to work</button></div> : <GiveWork key={createSession+':'+(payload?.navigationKey??'')} initialRequest={auth.userId?takeRequest(auth.userId,payload?.requestToken):undefined} draftTurnId={payload?.draftTurnId} draft={draft} initialAssignedMemberId={payload?.assignedMemberId} initialRole={createRole ?? (TEAM_ROLES.includes(payload?.role as TeamRole) ? payload?.role as TeamRole : undefined)} companyId={draft?.companyId ?? payload?.companyId} onCancel={() => setCreating(false)} onResponsibility={id => { openResponsibility(id); setCreateSession(n => n+1); }} onCreated={id => { openJob({id}); setCreateSession(n=>n+1); }} />}</div></RetainedSection>
        {visitedResponsibilities.map(id => <RetainedSection key={id} active={!creating && !selected && responsibilityId === id}><div className={`${embedded ? "" : "h-full overflow-y-auto"} p-4 sm:p-5 space-y-4`}><button className="ui-button" onClick={back}>← Work</button><ResponsibilityDetail id={id} onJob={id => openJob({id})} /></div></RetainedSection>)}
        {visitedJobs.map(f => <RetainedSection key={keyOf(f)} active={!creating && Boolean(selected && keyOf(selected) === keyOf(f))}><div className={embedded ? "min-w-0" : "h-full overflow-y-auto"}><div className="px-4 pt-4"><button className="ui-button" onClick={back}>← {responsibilityId ? 'Responsibility' : 'Work'}</button></div><WorkDetail jobId={f.id} runId={f.runId} deliveryId={f.deliveryId} opportunityId={f.opportunityId} /></div></RetainedSection>)}
    </div>;
}
