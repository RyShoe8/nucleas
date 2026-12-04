'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import NeedsMe from './workspace/NeedsMe';
import { useEffect, useState } from 'react';
import type { ModuleRenderContext } from '@/lib/os/types';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { TEAM, TEAM_ROLES, teamRoleFor, type TeamRole } from '@/lib/companies/teamRoles';
import { scheduleLabel } from './jobs/JobPrimitives';
import type { JobView } from './workspace/workTypes';
import { attentionQueue } from './jobs/workQueue';
import { workState } from '@/lib/work/presentation';
import { useActivity } from './jobs/ActivityList';
import WorkspaceNavigation from './workspace/WorkspaceNavigation';
import RetainedSection from './workspace/RetainedSection';
import WorkDetail from './workspace/WorkDetail';
import GiveWork from './workspace/GiveWork';
import ResponsibilityDetail, { useResponsibilities, responsibilityNeedsYou } from './workspace/Responsibilities';
import type { WorkDraft } from '@/lib/work/drafts';
import { useVoiceWorkspace } from '../voice/VoiceWorkspace';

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
    const memberMatches = (id: string | undefined, role: string) => (!payload?.role || role === payload.role) && (!payload?.assignedMemberId || id === payload.assignedMemberId || (!id && payload.ownerKind !== 'additional'));
    const rows = [
        ...(jobs ?? []).filter(j => !j.responsibilityId && memberMatches(j.assignedMemberId, teamRoleFor(j))).map(j => ({ key: 'job:' + j.id, companyId: j.companyId, company: j.companyName, title: j.design?.title ?? j.request, detail: `${j.ownerName ?? TEAM[teamRoleFor(j)].name} · ${j.design?.schedule.kind === 'once' ? 'One-off' : scheduleLabel(j.design?.schedule)}`, state: j.attentionDismissed ? 'Dismissed until next run' : workState(j).label, needs: attentionQueue(j).length > 0 || (!j.attentionDismissed && workState(j).tone === 'attention' && !(j.attentionDismissedAt && j.updatedAt < j.attentionDismissedAt)), closed: ['done', 'archived', 'rejected'].includes(j.status), completed: j.status === 'done', open: () => openJob({ id: j.id }) })),
        ...responsibilities.rows.filter(r => memberMatches(r.agreement.assignedMemberId, r.agreement.role)).map(r => ({ key: 'responsibility:' + r.id, companyId: r.companyId, company: r.companyName, title: r.agreement.outcome, detail: `${TEAM[r.agreement.role].name} · Ongoing · ${r.targets.filter(t => t.status === 'current').length}/${r.targets.length} pages meet the standard`, state: r.error ? 'Blocked' : r.status === 'proposed' ? 'Confirm approach' : r.targets.some(t => t.status === 'review') ? 'Needs review' : r.status === 'active' ? 'Work enabled' : r.status === 'monitoring' ? 'Monitoring' : r.status, needs: responsibilityNeedsYou(r), closed: r.status === 'archived', completed: false, open: () => openResponsibility(r.id) })),
        ...(activity?.items ?? []).filter(i => (!payload?.companyId || i.companyId === payload.companyId) && memberMatches(i.assignedMemberId, i.teamRole ?? '') && !(i.kind === 'overview' && jobs?.some(j => j.id === i.open.payload?.jobId))).map(i => ({ key: 'activity:' + i.id, companyId: i.companyId ?? 'organization', company: i.companyName ?? 'Organization', title: i.title, detail: i.detail, state: i.status, needs: ['you', 'failed'].includes(i.group), closed: !['you', 'failed', 'working', 'set'].includes(i.group), completed: false, open: () => openTarget(i.open.window, i.open.payload) })),
    ].filter(r => matches(`${r.title} ${r.company} ${r.detail}`) && (view === 'history' || !r.closed || r.completed) && (view !== 'review' || r.needs));
    const companies = [...new Set(rows.map(r => r.companyId))].map(id => ({ id, name: rows.find(r => r.companyId === id)!.company, rows: rows.filter(r => r.companyId === id).sort((a,b) => Number(b.needs) - Number(a.needs)) })).sort((a,b) => Number(b.rows.some(r => r.needs)) - Number(a.rows.some(r => r.needs)) || a.name.localeCompare(b.name));
    return <div className={embedded ? "min-w-0" : "h-full min-h-0"}>
        <RetainedSection active={listVisible}><div className={`${embedded ? "" : "h-full overflow-y-auto"} p-4 sm:p-5 space-y-5`}>
            <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">{payload?.companyName ? `${payload.companyName} · Work` : 'Work'}</h2><p className="text-sm text-text-secondary">Outcomes, owners, and your next decision.</p></div>{canManage && <button className="ui-button-primary" onClick={() => setCreating(true)}>Give work</button>}</header>
            <div className="flex flex-wrap gap-2"><input className="ui-control min-w-0 flex-1" aria-label="Find work" placeholder="Find work…" value={query} onChange={e => setQuery(e.target.value)} /><select className="ui-control" aria-label="Work view" value={view} onChange={e => { setView(e.target.value); setJobs(null); }}><option value="active">Current & recent</option><option value="review">Needs me</option><option value="history">All work & history</option></select></div>
            {view === 'review' ? <NeedsMe companyId={payload?.companyId} query={query} changedAt={changedAt} role={payload?.role} assignedMemberId={payload?.assignedMemberId} onOpen={item => openTarget(item.moduleId, item.payload)}/> : <>            {(error || responsibilities.error || activity?.error) && <ErrorMessage className="text-amber-300">{error || responsibilities.error || activity?.error}</ErrorMessage>}
            {!jobs && !error && <p>Loading work…</p>}{jobs && jobs.length >= 200 && <p className="text-sm text-amber-300">Showing the latest 200 assignments. Open a company to narrow the scope.</p>}
            {companies.map(c => <details key={c.id} open={Boolean(payload?.companyId || c.rows.some(r => r.needs))} className="rounded-xl border border-border"><summary className="cursor-pointer p-4 font-medium">{c.name} <span className="text-sm font-normal text-text-secondary">· {c.rows.filter(r => !r.closed).length} active{c.rows.some(r => r.needs) ? ` · ${c.rows.filter(r => r.needs).length} need you` : ''}</span></summary><ul className="divide-y divide-border border-t border-border">{c.rows.map(r => <li key={r.key}><button className="flex w-full flex-wrap items-center gap-3 p-4 text-left hover:bg-background-card" onClick={r.open}><span className="min-w-0 flex-1"><strong className="block break-words text-sm">{r.title}</strong><span className="text-xs text-text-secondary">{r.detail}</span></span><span className={`text-sm ${r.needs ? 'text-primary' : 'text-text-secondary'}`}>{r.state} →</span></button></li>)}</ul></details>)}
            {jobs && !companies.length && !error && <p className="text-sm text-text-secondary">{view === 'review' ? 'Nothing needs your decision in this view.' : 'No work matches this view.'}</p>}
            <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Specialist tools</summary><div className="mt-3 flex flex-wrap gap-2">{[['marketing', 'Publishing setup'], ['content', 'Article editor'], ['building', 'Code & design']].map(([id,label]) => <button key={id} className="ui-button" onClick={() => wm.open(id,{payload:{...(payload?.companyId ? {companyId:payload.companyId,companyName:payload.companyName??''}: {})}})}>{label}</button>)}</div></details>
</>}
        </div></RetainedSection>
        <RetainedSection active={creating}><div className={`${embedded ? "" : "h-full overflow-y-auto"} p-4 sm:p-5`}>{payload?.draftTurnId && !draft ? <div className="space-y-3"><p role={error ? 'alert' : 'status'}>{error || 'Loading work agreement…'}</p><button className="ui-button" onClick={() => setCreating(false)}>Back to work</button></div> : <GiveWork key={createSession} draftTurnId={payload?.draftTurnId} draft={draft} initialAssignedMemberId={payload?.assignedMemberId} initialRole={TEAM_ROLES.includes(payload?.role as TeamRole) ? payload?.role as TeamRole : undefined} companyId={draft?.companyId ?? payload?.companyId} onCancel={() => setCreating(false)} onResponsibility={id => { openResponsibility(id); setCreateSession(n => n+1); }} onCreated={id => { openJob({id}); setCreateSession(n=>n+1); }} />}</div></RetainedSection>
        {visitedResponsibilities.map(id => <RetainedSection key={id} active={!creating && !selected && responsibilityId === id}><div className={`${embedded ? "" : "h-full overflow-y-auto"} p-4 sm:p-5 space-y-4`}><button className="ui-button" onClick={back}>← Work</button><ResponsibilityDetail id={id} onJob={id => openJob({id})} /></div></RetainedSection>)}
        {visitedJobs.map(f => <RetainedSection key={keyOf(f)} active={!creating && Boolean(selected && keyOf(selected) === keyOf(f))}><div className={embedded ? "min-w-0" : "h-full overflow-y-auto"}><div className="px-4 pt-4"><button className="ui-button" onClick={back}>← {responsibilityId ? 'Responsibility' : 'Work'}</button></div><WorkDetail jobId={f.id} runId={f.runId} deliveryId={f.deliveryId} opportunityId={f.opportunityId} /></div></RetainedSection>)}
    </div>;
}
