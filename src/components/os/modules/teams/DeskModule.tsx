'use client';
import { Fragment, useEffect, useRef, useState } from 'react';
import { executionRoute } from '@/lib/operator/routing';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import SurfaceIcon from '../../shell/SurfaceIcon';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { visibleInterval } from '@/lib/os/visibleInterval';
import WorkDetail from '../workspace/WorkDetail';
import GiveWork from '../workspace/GiveWork';
import ResponsibilityDetail from '../workspace/Responsibilities';
import ModuleRegistry from '@/lib/os/moduleRegistry';
import { TEAM, TEAM_ROLES, type TeamRole } from '@/lib/companies/teamRoles';
import type { ModuleRenderContext } from '@/lib/os/types';
import { workHeading, workCadence } from '../jobs/JobPrimitives';
import { post } from '../comms/TeamChat';
import type { JobView } from '../workspace/workTypes';
import { attentionFor, firstName, jobLine, jobsFor, money, nameOf, useTeamWork } from './useTeamWork';
import { Avatar, RequestCard } from './TeamParts';
import styles from './Teams.module.css';

/** One teammate's desk: what they are doing now, their screen, a conversation with them, their queue and their receipts. */
export default function DeskModule({ payload, windowId }: Partial<ModuleRenderContext>) {
  const role = (TEAM_ROLES as readonly string[]).includes(payload?.role ?? '') && TEAM[payload!.role as TeamRole].active ? payload!.role as TeamRole : 'marketing';
  return <Desk key={JSON.stringify(payload ?? {})} role={role} payload={payload ?? {}} windowId={windowId ?? "desk"} />;
}

type Foot = 'queue' | 'receipts' | 'how';

function Desk({ role, payload, windowId }: { role: TeamRole; payload: Record<string, string>; windowId: string }) {
  const wm = useWindowManager(), auth = useOsAuth();
  const admin = auth.isAdmin || auth.role === 'Administrator', canManage = admin || auth.isManagerOrAdmin;
  const [foot, setFoot] = useState<Foot>('queue');
  const [focus, setFocus] = useState<Record<string,string> | null>(payload.jobId || payload.deskTool || payload.responsibilityId || payload.create ? payload : null);
  const { jobs, mates, attention, error } = useTeamWork(!focus);
  const name = payload.employeeName || nameOf(mates, role), first = firstName(name);
  const mine = jobsFor(jobs, [role]).filter(j => (!payload.companyId || j.companyId === payload.companyId) && (!payload.assignedMemberId || j.assignedMemberId === payload.assignedMemberId));
  const current = mine[0];
  const line = current ? jobLine(current) : null;
  const waiting = attentionFor(attention, mine, [name]).filter(i => (!payload.companyId || i.companyId === payload.companyId) && (!payload.assignedMemberId || i.payload.assignedMemberId === payload.assignedMemberId));
  const currentAsks = current ? waiting.filter(i => i.payload.jobId === current.id) : [];
  const openWork = (job: JobView, extra: Record<string, string> = {}) => setFocus({ jobId: job.id, ...extra });
  const talk = () => wm.open('comms', { payload: { view: 'team', roomTopic: current ? workHeading(current) : `Talk with ${first}`, teammateRole: role, ...(current ? { companyId: current.companyId } : {}) } });
  const give = () => setFocus({ create: '1' });
  const run = current?.runs[0];
  const steps = run?.status === 'running' ? run.progress.slice(-4) : [];
  const receipts = mine.flatMap(j => j.runs.filter(r => r.finishedAt).map(r => ({ job: j, run: r }))).sort((a, b) => b.run.finishedAt!.localeCompare(a.run.finishedAt!)).slice(0, 20);

  if (focus) {
    const specialist = focus.deskTool && focus.deskTool !== 'work';
    const tool = specialist && focus.deskTool !== 'desk' ? ModuleRegistry.get(focus.deskTool) : undefined;
    const allowed = tool && (tool.permissions === 'admin' ? admin : tool.permissions === 'manager' ? canManage : true);
    return <section className="flex h-full min-h-0 flex-col">
      {!(windowId.startsWith('workspace-') && focus === payload) && <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <button className="ui-button" onClick={() => setFocus(null)}>← {name}’s desk</button>
        <span className="text-sm text-text-secondary">{[payload.companyName, TEAM[role].name].filter(Boolean).join(' · ')}</span>
      </header>}
      <div className="min-h-0 flex-1 overflow-auto">
        {specialist ? allowed ? tool.render({ windowId, moduleId: tool.id, payload: focus }) : <p role="status">This tool is unavailable.</p>
          : focus.create && canManage ? <GiveWork initialRole={role} initialAssignedMemberId={payload.assignedMemberId} companyId={payload.companyId} onCancel={() => setFocus(null)} onCreated={jobId => setFocus({ jobId })} onResponsibility={responsibilityId => setFocus({ responsibilityId })} />
          : focus.jobId ? <WorkDetail jobId={focus.jobId} runId={focus.runId} opportunityId={focus.opportunityId} deliveryId={focus.deliveryId} />
          : focus.responsibilityId ? <ResponsibilityDetail id={focus.responsibilityId} onJob={jobId => setFocus({ jobId })} />
          : <p role="status">This assignment is unavailable.</p>}
      </div>
    </section>;
  }
  return <div className={styles.desk}>
    <header className={styles.dhead}>
      <Avatar name={name} role={role} size="lg" need={waiting.length > 0} />
      <div className="min-w-0"><h1>{name}<small>{TEAM[role].name}</small></h1>
        <p>{current ? <>{workHeading(current)} · <span className={styles.co}>{current.companyName}</span></> : jobs ? 'Free for new work' : 'Loading…'}</p></div>
      <span className={styles.spacer} />
      {executionRoute({kind:'application',desktop:typeof window!=='undefined'&&!!window.nucleasDesktop?.operator})==='desktop' &&
        <button type="button" className={styles.btn} onClick={()=>setFocus({deskTool:'tools',tool:'operator',role,
          companyId:payload.companyId||current?.companyId||'',assignedMemberId:payload.assignedMemberId||''})}>Use an app</button>}
      {canManage && <button type="button" className={styles.btn} onClick={give}><SurfaceIcon name="plus" width={17} />Give work</button>}
      {admin && <button type="button" className={styles.btn} onClick={() => wm.open('settings')}><SurfaceIcon name="people" width={17} />Look</button>}
      <button type="button" className={`${styles.btn} ${styles.pri}`} onClick={talk}><SurfaceIcon name="recording" width={17} />Talk live</button>
    </header>

    <details><summary className="cursor-pointer text-sm text-text-secondary">Work progress &amp; schedule</summary><div className={styles.plan}>
      <b>Plan</b>
      {!current && <span className={styles.step}>Waiting for work</span>}
      {current && <>
        {steps.slice(0, -1).map((s, n) => <Fragment key={n}><span className={styles.step} data-s="done">{s}</span><span className={styles.sep} /></Fragment>)}
        <span className={styles.step} data-s={line?.running ? 'now' : line?.state.tone === 'done' ? 'done' : undefined}>{line?.step ?? line?.state.label}</span>
        {currentAsks.map(a => <Fragment key={a.id}><span className={styles.sep} /><span className={styles.step} data-s="ask">{a.title} · needs you</span></Fragment>)}
        {current.nextRunAt && <><span className={styles.sep} /><span className={styles.step}>Next run {new Date(current.nextRunAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</span></>}
      </>}
    </div></details>

    <div className={styles.dgrid}>
      <section className={styles.stagewrap} aria-label={`${first}'s screen`}>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        {current ? <Screen job={current} name={first} onOpen={extra => openWork(current, extra)} /> : <div className={styles.stage}><div className={styles.screen}><p className={styles.empty}>{first} has nothing in progress.</p></div></div>}
      </section>
      <aside className={styles.convo} aria-label={`Talk with ${first}`}>
        <div className={styles.asks} hidden={!waiting.length}>{waiting.map(i => <RequestCard key={i.id} item={i} role={role} />)}</div>
        <DeskChat role={role} name={name} />
      </aside>
    </div>

    <details className={styles.dfoot}><summary className="cursor-pointer p-2 text-sm">Assignments &amp; history · {mine.length}</summary>
      <div className={styles.tabs} role="tablist" aria-label={`${first}'s work`}>
        <button type="button" role="tab" aria-selected={foot === 'queue'} onClick={() => setFoot('queue')}>Queue · {mine.length}</button>
        <button type="button" role="tab" aria-selected={foot === 'receipts'} onClick={() => setFoot('receipts')}>Receipts</button>
        <button type="button" role="tab" aria-selected={foot === 'how'} onClick={() => setFoot('how')}>How {first} works</button>
      </div>
      <div className={styles.pane}>
        {foot === 'queue' && (mine.length ? mine.map((j, n) => { const l = jobLine(j); return <div key={j.id} className={styles.li}>
          <em>{n === 0 && (l.running || l.state.tone === 'attention') ? 'Now' : j.nextRunAt ? new Date(j.nextRunAt).toLocaleDateString([], { weekday: 'short' }) : 'Next'}</em>
          <span><button type="button" onClick={() => openWork(j)}>{workHeading(j)}</button> <small className="text-text-secondary">· {l.state.label} · {workCadence(j)}</small></span>
          <span className={styles.co}>{j.companyName}</span></div>; }) : <p className={styles.empty}>Nothing queued.</p>)}
        {foot === 'receipts' && (receipts.length ? receipts.map(({ job, run }) => <div key={run.id} className={styles.li}>
          <time>{new Date(run.finishedAt!).toLocaleDateString([], { month: 'short', day: 'numeric' })}</time>
          <span><button type="button" onClick={() => openWork(job, { runId: run.id })}>{workHeading(job)}</button> <small className="text-text-secondary">· {run.status === 'completed' ? 'Done' : run.status === 'needs_review' ? 'Waiting for review' : run.status === 'failed' ? 'Failed' : run.status === 'rejected' ? 'Declined' : run.status}{run.review ? ` · review ${run.review.verdict === 'pass' ? 'passed' : 'flagged issues'}` : ''} · {run.costUnknown ? 'cost unknown' : money(run.costMicros)}</small></span>
          <span className={styles.co}>{job.companyName}</span></div>) : <p className={styles.empty}>No finished work yet.</p>)}
        {foot === 'how' && <div className="grid gap-2 py-2 text-sm"><p><strong>What {first} does:</strong> {TEAM[role].remit}</p><p><strong>How:</strong> {TEAM[role].process}</p><p className="text-text-secondary">{first} works for every company. The company is a tag on each piece of work. Each piece of work has its own review setting, schedule and budget, set when you open it.</p></div>}
      </div>
    </details>
  </div>;
}

/**
 * What the teammate is doing, as it happens. A directory submission shows the real browser; everything else shows
 * the run's own steps. Nothing here is simulated.
 */
function Screen({ job, name, onOpen }: { job: JobView; name: string; onOpen: (extra?: Record<string, string>) => void }) {
  const live = job.opportunities?.find(o => o.submission?.state === 'submitting');
  const handoff = job.opportunities?.find(o => o.submission?.state === 'needs_human');
  const run = job.runs[0];
  const line = jobLine(job);
  return <>
    <div className={styles.sbar}>
      <span className={styles.live} data-on={line.running || live ? '1' : undefined}>{live ? `Live · ${name}'s browser` : line.running ? `Live · ${name} is working` : `${name}'s latest work`}</span>
      <span className="text-sm text-text-secondary">{line.state.label}</span>
      <span className={styles.spacer} />
      {handoff && <button type="button" className={`${styles.btn} ${styles.sm} ${styles.need}`} onClick={() => onOpen({ opportunityId: handoff.id })}>Take over at {name}&apos;s desk</button>}
      <button type="button" className={`${styles.btn} ${styles.sm}`} onClick={() => onOpen(run ? { runId: run.id } : {})}>{run && !line.running ? 'View result' : 'Open work'}</button>
    </div>
    <div className={styles.stage}>
      <div className={styles.chrome}><i /><i /><i /><span className={styles.url}>{live ? live.opportunityUrl : `${job.companyName} · ${workHeading(job)}`}</span></div>
      <div className={styles.screen}>
        {live ? <LiveView opportunityId={live.id} /> : run ? <>
          <ul className={styles.log}>{run.progress.map((p, n) => <li key={n} data-now={line.running && n === run.progress.length - 1 ? '1' : undefined}>{p}</li>)}
            {!run.progress.length && <li data-now={line.running ? '1' : undefined}>{run.progressState.label}</li>}</ul>
          {run.status !== 'running' && <p className="mt-4 text-sm text-text-secondary">{run.status === 'completed' ? 'Finished' : run.status === 'needs_review' ? 'Finished and waiting for review' : run.status === 'failed' ? `Stopped: ${run.error ?? 'the run failed'}` : 'Ended'}{run.finishedAt ? ` · ${new Date(run.finishedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}.</p>}
        </> : <p className="text-sm text-text-secondary">{name} has not started this yet. {job.nextRunAt ? `It runs ${new Date(job.nextRunAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>}
      </div>
    </div>
  </>;
}

/** Read-only frames of the worker's browser while a submission runs. Taking control happens in the work itself. */
function LiveView({ opportunityId }: { opportunityId: string }) {
  const [image, setImage] = useState(''), [note, setNote] = useState('Connecting to the browser…');
  useEffect(() => {
    const controller = new AbortController();
    const poll = async () => {
      try {
        const r = await fetch('/api/os/link-submission/handoff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opportunityId, action: 'observe' }), signal: controller.signal });
        if (!r.ok) throw Error();
        const d = await r.json(); if (!controller.signal.aborted) { setImage(d.image || ''); setNote(d.ready ? '' : 'Waiting for the browser.'); }
      } catch { if (!controller.signal.aborted) setNote('The live view is not available right now.'); }
    };
    void poll(); const stop = visibleInterval(() => void poll(), 2000);
    return () => { controller.abort(); stop(); };
  }, [opportunityId]);
  return <>{image ? <img alt="Live view of the browser, read only" src={`data:image/jpeg;base64,${image}`} /> : <p role="status" className="text-sm text-text-secondary">{note}</p>}</>;
}

interface Line { id: string; authorName: string; text: string; at: string; mine: boolean; teammateRole?: string }

/** This person's own conversation with the teammate. Every message gets an answer; nothing here starts work by itself. */
function DeskChat({ role, name }: { role: TeamRole; name: string }) {
  const [room, setRoom] = useState(''), [lines, setLines] = useState<Line[] | null>(null), [text, setText] = useState('');
  const [busy, setBusy] = useState(false), [thinking, setThinking] = useState(false), [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const first = firstName(name);
  useEffect(() => {
    let live = true;
    void post('/api/os/teammates/desk', { role }).then(d => { if (live) setRoom(d.id); }).catch(e => { if (live) setError(e instanceof Error ? e.message : 'Could not open the conversation.'); });
    return () => { live = false; };
  }, [role]);
  const load = async (id = room) => {
    if (!id) return;
    const r = await fetch(`/api/os/comms/team/${id}`, { cache: 'no-store' }); const d = await r.json().catch(() => ({}));
    if (r.ok) setLines(d.messages);
  };
  useEffect(() => {
    if (!room) return;
    let live = true;
    const tick = () => { if (live) void load(room).catch(() => undefined); };
    queueMicrotask(tick); const stop = visibleInterval(tick, 10_000);
    return () => { live = false; stop(); };
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const box = end.current; if (box) box.scrollTop = box.scrollHeight; }, [lines?.length, thinking]);
  const send = async (body: string) => {
    body = body.trim(); if (!body || !room) return;
    setBusy(true); setError('');
    try {
      await post(`/api/os/comms/team/${room}`, { text: body }); setText(''); await load();
      setThinking(true);
      await post(`/api/os/comms/team/${room}/room`, { action: 'ask' }); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send.'); }
    finally { setBusy(false); setThinking(false); }
  };
  return <div className="flex min-h-0 flex-1 flex-col">
    <div ref={end} className={`${styles.msgs} flex-1`} aria-live="polite">
      {lines === null && !error && <p role="status" className="text-sm text-text-secondary">Opening {first}&apos;s desk…</p>}
      {lines?.length === 0 && <p className="text-sm text-text-secondary">Ask {first} anything about their work: what they are doing, what is left, or what they need from you.</p>}
      {lines?.map(m => <div key={m.id} className={styles.msg}><Avatar name={m.teammateRole ? name : m.authorName} role={m.teammateRole ? role : undefined} />
        <div className="min-w-0"><div className={styles.who}>{m.teammateRole ? name : m.mine ? 'You' : m.authorName}<small>{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></div><p>{m.text}</p></div></div>)}
      {thinking && <p role="status" className="text-sm text-text-secondary">{first} is typing…</p>}
    </div>
    <div className={styles.compose}>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className={styles.sugs}>{['What are you working on?', 'What is left?', 'What do you need from me?'].map(s => <button key={s} type="button" className={styles.chip} disabled={busy || !room} onClick={() => void send(s)}>{s}</button>)}</div>
      <form className={styles.composer} onSubmit={e => { e.preventDefault(); void send(text); }}>
        <textarea rows={1} value={text} maxLength={4000} placeholder={`Talk to ${first} about this work`} aria-label={`Message ${first}`} disabled={busy || !room}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
        <button type="submit" className={`${styles.btn} ${styles.pri}`} disabled={busy || !room || !text.trim()}>Send</button>
      </form>
    </div>
  </div>;
}
