'use client';
import TalkItThrough from './TalkItThrough';
import PlainFailure from './PlainFailure';
import { useEffect, useState } from 'react';
import { ownerOf, post, Results, ModelPath } from './JobPrimitives';
import type { LinkOpportunityStatus } from '@/lib/models/LinkOpportunity';
import type { LinkSubmissionSupport } from '@/lib/jobs/linkSubmissionSupport';
import { linkSubmissionPacket, manualSubmissionPage } from '@/lib/jobs/linkSubmission';
import { opportunityEvidence, opportunityInView } from './linkAttention';
import LinkSubmission from './LinkSubmission';
import RemoveWorkResult from './RemoveWorkResult';
import SubmissionBrowser, { SubmissionMonitor } from './SubmissionBrowser';
import { linkRelevance } from '@/lib/jobs/linkRelevance';
import SubmissionContactEditor from './SubmissionContactEditor';
import { isSubmissionInboxError } from '@/lib/submissions/contact';
import type { JobView } from '@/lib/jobs/jobs';
import type { LinkOpportunityView } from '@/lib/jobs/linkOpportunities';

const LABEL: Record<LinkOpportunityStatus, string> = { recommended: 'Ready to review', saved: 'Saved for later', approved: 'Ready to submit', rejected: 'Rejected', submitted: 'Submitted', live: 'Approved · live', submission_rejected: 'Declined by site', removed: 'Link removed', expired: 'Expired', nonexistent: 'Unavailable' };
const ACTIONABLE = ['recommended', 'saved', 'approved', 'rejected', 'submission_rejected'];

/** One plain sentence for the person's single manual step. */
export function humanStep(reasons: string[] = [], nextAction = ''): string {
    const text = reasons.join(' ');
    if (/captcha|security (?:check|challenge)|turnstile|verify you are human/i.test(text)) return 'Solve the CAPTCHA or security check on the page.';
    if (/sign.?in|log.?in|password/i.test(text)) return 'Sign in or set the password the site asks for.';
    if (/review before sending/i.test(text)) return 'Check the filled form, then continue to send it.';
    return reasons[0] || (!/own browser|separate session/i.test(nextAction) && nextAction.trim()) || 'Check the form for anything still required.';
}

function DirectoryPage({url, children}: { url: string; children: React.ReactNode }) {
    const [error, setError] = useState('');
    return <><button type="button" className="ui-button" onClick={async () => {
        setError('');
        try {
            if (window.nucleasDesktop) {
                if (!window.nucleasDesktop.openDirectory) throw Error('Update Nucleas Desktop to view the directory here.');
                await window.nucleasDesktop.openDirectory(url);
            } else window.open(url, '_blank', 'noopener,noreferrer');
        } catch (e) { setError(e instanceof Error ? e.message : 'The directory could not open.'); }
    }}>{children}</button>{error && <p role="alert">{error}</p>}</>;
}

function OpportunityCard({ job, opportunity: o, support, onCheckSupport, onChange }: {
    job: JobView; opportunity: LinkOpportunityView; support: LinkSubmissionSupport | null;
    onCheckSupport: () => void; onChange: (job: JobView) => void;
}) {
    const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState('');
    const [pageUrl, setPageUrl] = useState(o.liveLinkUrl ?? '');
    const state = o.submission?.state;
    const [fixInbox, setFixInbox] = useState(false);
    const [watch, setWatch] = useState(false);
    const refresh = async () => {
        try {
            const res = await fetch('/api/os/jobs/' + job.id, {cache:'no-store'});
            const data = await res.json();
            if (!res.ok || !data.job) throw Error();
            onChange(data.job);
        } catch { setError('Could not refresh the listing. Check its status before trying again.'); }
    };
    const needsHuman = state === 'needs_human';
    const inflight = state === 'queued' || state === 'submitting';
    const uncertain = state === 'uncertain';
    const stop = o.submission?.receipt?.stop;
    const retained = !!o.submission?.receipt?.handoff && new Date(o.submission.receipt.handoff.expiresAt).getTime() > Date.now();
    const paid = o.values.listing_cost === 'paid';
    const done = ['submitted', 'live'].includes(o.status);
    const canAct = job.canManage && ACTIONABLE.includes(o.status) && !inflight;
    const canSend = canAct && !retained && !uncertain && (!o.submission || state === 'manual' || needsHuman) && !paid;
    const canAllowRetry = canAct && !retained && uncertain && !paid;
    const historical = inflight || uncertain || done;
    const submissionEmail = historical ? o.submission?.contact?.email ?? o.submission?.receipt?.submissionContact?.email : job.submissionContact?.email;
    const packet = linkSubmissionPacket(job.companyName, o, submissionEmail);
    const destination = manualSubmissionPage(packet.page, stop?.url);
    const run = job.runs.find(r => r.id === o.runId);
    const startedAt = run?.startedAt ?? o.runStartedAt;
    const evidence = run ? opportunityEvidence(run, o) : undefined;
    const relevance = linkRelevance(o.values);
    const checks = evidence?.issues.length ?? 0;
    const mutate = async (label: string, body: Record<string, unknown>) => {
        setBusy(label); setError('');
        try {
            const result = await post(job.id, { opportunityId: o.id, ...body });
            if (!result.job || result.error) throw Error(result.error ?? 'Could not save this action.');
            onChange(result.job); window.dispatchEvent(new Event('nucleas:jobs-changed'));
        } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not save this action.'); }
        finally { setBusy(null); }
    };
    const update = (status: LinkOpportunityStatus) => void mutate(status, { action: 'opportunity_status', status, ...(pageUrl.trim() ? { liveLinkUrl: pageUrl.trim() } : {}) });
    const markSubmitted = <button type="button" className="ui-button-primary" disabled={!!busy} onClick={() => update('submitted')}>{busy === 'submitted' ? 'Saving…' : 'Mark as submitted'}</button>;
    let host = o.opportunityUrl;
    try { host = new URL(o.opportunityUrl).hostname.replace(/^www\./, ''); } catch { /* Keep saved destination. */ }

    // One status word per candidate.
    const status = (retained || needsHuman) && canAct && !done && !inflight ? 'Needs you' : inflight ? 'Running' : uncertain && !done ? 'Needs a check'
        : o.status === 'live' ? o.indexedAt ? 'Live · indexed' : 'Live' : o.status === 'submitted' ? 'Submitted'
        : ['recommended', 'approved'].includes(o.status) ? o.submission?.movedOn ? 'Moved on' : 'Ready' : LABEL[o.status];
    const tone = status === 'Needs you' || status === 'Needs a check' ? 'border-sky-400/60 text-sky-300' : status === 'Running' ? 'border-primary/60 text-primary' : done ? 'border-emerald-400/60 text-emerald-300' : 'border-border';

    const packetView = <LinkSubmission companyName={job.companyName} opportunity={o} submissionEmail={submissionEmail} />;
    const canSubmit = canSend && o.values.listing_cost === 'free' && packet.page && support?.available && job.submissionContact;
    const step = done ? 3 : inflight || retained || uncertain || paid ? 2 : 1;
    const more: React.ReactNode[] = [];
    let next: React.ReactNode = null;
    if (o.status === 'nonexistent') next = <p>{o.verificationMessage || o.note || 'This page is unavailable.'}</p>;
    else if (done) next = <p role="status" className="text-emerald-400">{o.status === 'live' ? 'The link is live.' : o.submission?.receipt?.progress === 'awaiting_moderation' ? 'Submitted. Waiting for the directory to approve it.' : 'Submission recorded. Nucleas will check for a live link.'}</p>;
    else if (inflight) next = state === 'submitting' && job.canManage
        ? <SubmissionMonitor opportunityId={o.id} onControlRequested={()=>setWatch(true)} onFinished={refresh}/>
        : <p role="status">Nucleas is preparing the listing. You can leave this screen.</p>;
    else if (canAct && retained) next = <SubmissionBrowser key={o.submission?.receipt?.handoff?.revision}
        openOnHandoff={watch} opportunityId={o.id} report={o.submission?.receipt?.fieldReport} alerts={stop?.alerts}
        handoffCount={o.submission?.receipt?.handoffCount} humanStep={humanStep(stop?.reasons, stop?.nextAction)} onChange={refresh} />;
    else if (canAct && uncertain) next = <>
        <p>Nucleas could not confirm receipt. Check for an existing or pending listing before trying again.</p>
        <div className="flex flex-wrap gap-2">{destination && <DirectoryPage url={destination}>Check listing</DirectoryPage>}
            {markSubmitted}
            {canAllowRetry && <button type="button" className="ui-button" disabled={!!busy} onClick={() => void mutate('allow_retry', { action: 'allow_submission_retry', checked: true, expectedUpdatedAt: o.updatedAt })}>I checked, no listing found. Enable retry</button>}
        </div>
    </>;
    else if (canAct) next = <>
        <p className="text-sm font-medium break-words">{job.companyName} · {o.targetUrl}</p>
        {packet.description && <p className="text-sm whitespace-pre-wrap break-words">{packet.description}</p>}
        <details><summary className="cursor-pointer text-sm text-primary">View all fields</summary>{packetView}</details>
        {checks > 0 && <details className="text-sm text-amber-300"><summary className="cursor-pointer">{checks} research {checks === 1 ? 'check needs' : 'checks need'} review</summary>
            <ul className="list-disc pl-5">{evidence?.issues.map((issue,i)=><li key={i}>{issue.problem}</li>)}</ul></details>}
        {stop && <p className="text-sm text-amber-300">{humanStep(stop.reasons,stop.nextAction)}</p>}
        {!paid && !job.submissionContact && <><p>Choose the email to use for this listing.</p><SubmissionContactEditor job={job} onChange={onChange}/></>}
        {canSubmit && <p className="text-xs text-text-secondary">Nucleas will use {job.submissionContact?.email}. If the site needs you, the form will appear here.</p>}
        {canSubmit ? <button type="button" className="ui-button-primary" disabled={!!busy} onClick={() => void mutate('submit', {action:'submit_opportunity'})}>
            {busy === 'submit' ? 'Starting…' : 'Submit listing'}</button>
            : !paid && !support ? <p role="status">Checking availability…</p>
            : o.values.listing_cost !== 'free' || !support?.available ? <>
                <p>{paid ? 'This directory charges a fee. Check the price before submitting.' : o.values.listing_cost !== 'free' ? 'Check the price on the form before submitting.' : 'Automatic submission is unavailable. You can complete the form here.'}</p>
                <div className="flex flex-wrap gap-2">{destination && <DirectoryPage url={destination}>Open form</DirectoryPage>}
                    {markSubmitted}{!paid && !support?.available && <button type="button" className="ui-button" onClick={onCheckSupport}>Check again</button>}</div>
            </> : !packet.page ? <p>No verified form is available.</p> : null}
    </>;
    if (canAct && (retained || (!uncertain && o.values.listing_cost === 'free' && support?.available))) {
        if (destination && !retained) more.push(<DirectoryPage key="manual" url={destination}>Open form manually</DirectoryPage>);
        more.push(<span key="mark">{markSubmitted}</span>);
    }
    if (canAct && o.status !== 'saved') more.push(<button key="save" type="button" className="ui-button" disabled={!!busy} onClick={() => update('saved')}>Save for later</button>);
    if (canAct && o.status !== 'rejected') more.push(<button key="reject" type="button" className="ui-button" disabled={!!busy} onClick={() => update('rejected')}>Reject</button>);
    if (job.canManage && !inflight) {
        if (o.liveLinkUrl && ['submitted', 'live', 'removed'].includes(o.status)) more.push(<button key="verify" type="button" className="ui-button" disabled={!!busy} onClick={() => void mutate('verify', { action: 'verify_opportunity' })}>Verify link</button>);
        if (o.status === 'submitted') more.push(<button key="declined" type="button" className="ui-button" disabled={!!busy} onClick={() => update('submission_rejected')}>Site declined it</button>);
        if (o.status === 'live') more.push(<button key="removed" type="button" className="ui-button" disabled={!!busy} onClick={() => update('removed')}>Mark link removed</button>);
        if (['removed', 'submission_rejected'].includes(o.status)) more.push(<button key="expire" type="button" className="ui-button" disabled={!!busy} onClick={() => update('expired')}>Archive</button>);
        if (o.status === 'expired') more.push(<button key="resave" type="button" className="ui-button" disabled={!!busy} onClick={() => update('saved')}>Save for later</button>);
        if (['saved', 'rejected'].includes(o.status)) more.push(<RemoveWorkResult key="remove" jobId={job.id} id={o.id} kind="opportunity" label={host} onChange={onChange} />);
    }

    return <article data-opportunity-id={o.id} className="space-y-4 rounded-xl border border-border p-3 sm:p-5">
        <header className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1 basis-48">
                <h3 className="break-words text-lg font-semibold">{host}</h3>
                <p className="mt-1 line-clamp-1 text-xs text-text-secondary">{String(o.values.opportunity_type ?? 'Link listing').replace(/\s*\(.*\)$/, '')}{paid ? ' · paid' : o.values.listing_cost === 'free' ? ' · free' : ''}</p>
                {startedAt && <time dateTime={startedAt} className="mt-1 block text-xs tabular-nums text-text-secondary">
                    Run · {new Date(startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </time>}
            </div>
            <span className={`rounded-full border px-2 py-1 text-xs ${tone}`}>{status}</span>
            {more.length > 0 && <details className="relative"><summary className="ui-button cursor-pointer list-none" aria-label={`More actions for ${host}`}>More ▾</summary><div className="absolute right-0 z-20 mt-1 flex w-48 flex-col gap-1 rounded-lg border border-border bg-background p-2 shadow-xl [&_.ui-button]:w-full [&_.ui-button]:justify-start">{more}</div></details>}
        </header>
        {relevance.needsDirectoryReview && canAct && !retained && !uncertain && <p className="text-sm text-text-secondary">Audience fit: {relevance.score}/100. Review the fit before submitting.</p>}
        {next && <section aria-label={`Next step for ${host}`} className="space-y-3 rounded-lg border border-border bg-background-elevated/40 p-3 sm:p-4">
            {(canAct || inflight || done) && <ol className="submission-progress" aria-label="Listing progress">
                {['Review', 'Submit', 'Done'].map((label,i)=><li key={label} aria-current={step===i+1?'step':undefined} data-complete={step>i+1}>{step>i+1?'✓':i+1} {label}</li>)}
            </ol>}
            {next}
        </section>}
        {!error && stop && !retained && !done && !inflight && <><PlainFailure jobId={job.id} opportunityId={o.id} raw={[stop.title, ...stop.reasons].filter(Boolean).join('\n')} /><TalkItThrough jobId={job.id} runId={o.runId} opportunityId={o.id} name={ownerOf(job)} /></>}
        {error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-red-400">{error}</p>{isSubmissionInboxError(error) ? <button type="button" className="ui-button" aria-expanded={fixInbox} onClick={() => setFixInbox(open => !open)}>Change the email</button> : <TalkItThrough jobId={job.id} runId={o.runId} opportunityId={o.id} error={error} name={ownerOf(job)} />}</div>}
        {error && fixInbox && isSubmissionInboxError(error) && <div className="space-y-2"><SubmissionContactEditor job={job} onChange={onChange} onSaved={() => { setFixInbox(false); setError(''); }} /><p className="text-xs text-text-secondary">After the inbox shows as connected, choose Submit again.</p></div>}
        <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Details</summary><div className="mt-4 space-y-6">
            <p className="break-all">{o.opportunityUrl}</p>
            {o.status !== 'nonexistent' && (!canAct || retained || uncertain) && packetView}
            {job.canManage && [...ACTIONABLE, 'submitted'].includes(o.status) && !inflight && <label className="block text-xs text-text-secondary">Submitted page URL (optional)<input aria-label="Submitted page URL" type="url" className="ui-control mt-1 w-full" value={pageUrl} onChange={e => setPageUrl(e.target.value)} placeholder="https://…" />{o.status === 'submitted' && pageUrl.trim() !== (o.liveLinkUrl ?? '') && <button className="ui-button mt-2" disabled={!!busy || !pageUrl.trim()} onClick={() => update('submitted')}>Save page URL</button>}</label>}
            <section className="space-y-3"><h4 className="font-semibold">Research & evidence</h4>{evidence ? <Results job={job} run={evidence} hideFix /> : <><p className="whitespace-pre-wrap">{String(o.values.strategic_reason ?? o.values.relevance_evidence ?? '')}</p><p className="whitespace-pre-wrap">{String(o.values.requirements ?? '')}</p>{o.sources.map(url => <a key={url} className="block break-all underline" href={url} target="_blank" rel="noreferrer">{url}</a>)}</>}</section>
            {(o.submission || o.verificationMessage || o.note || ['submitted', 'live', 'removed', 'submission_rejected', 'expired'].includes(o.status)) && <section className="space-y-2"><h4 className="font-semibold">Receipt & tracking</h4><Receipt opportunity={o} /></section>}
        </div></details>
    </article>;
}

function SubmissionActions({ actions }: { actions?: import('@/lib/submissions/publicForm').PublicSubmissionResult['actions'] }) {
    if (!actions?.length) return null;
    const labels = { account: 'Account form sent', continue: 'Intermediate step sent', submit: 'Listing submission attempted', unidentified: 'Write observed; purpose unconfirmed' };
    return <ol aria-label="Recorded browser actions" className="list-decimal space-y-1 pl-5">{actions.map((action, i) =>
        <li key={i}>{labels[action.kind]} · {action.by === 'worker' ? 'Nucleas' : 'During handoff'} · {action.path}{action.button && ` · ${action.button}`}</li>)}</ol>;
}

function Receipt({ opportunity: o }: { opportunity: LinkOpportunityView }) {
    const stop = o.submission?.receipt?.stop;
    const navigationRetries = o.submission?.receipt?.navigationRetries ?? [];
    return <div className="space-y-2">
        <SubmissionActions actions={o.submission?.receipt?.actions} />
        {o.submission?.receipt?.progress && <p className="font-medium">Progress: {{ details_entered: 'Details entered — not submitted', account_created: 'Account access established — listing not confirmed', awaiting_moderation: 'Awaiting directory moderation', receipt_confirmed: 'Receipt confirmed — publication not yet verified' }[o.submission.receipt.progress]}</p>}
        {stop && <><p>Stopped at step {stop.step}{stop.title ? ` · ${stop.title}` : ''}</p><ul className="list-disc space-y-1 pl-5">{stop.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>{!!stop.alerts?.length && <p><strong>The site says:</strong> {stop.alerts.join(' ')}</p>}</>}
        {(o.submission?.contact?.email ?? o.submission?.receipt?.submissionContact?.email) && <p className="break-all">Email for this attempt: {o.submission?.contact?.email ?? o.submission?.receipt?.submissionContact?.email}</p>}
        {o.submission?.receipt?.account ? <p>Directory account: {o.submission.receipt.account.email} · {{registration_sent:'Registration sent; verification not confirmed',verification_pending:'Awaiting email verification',verified:'Email verified',signed_in:'Signed in',needs_attention:'Needs attention'}[o.submission.receipt.account.status]}. {o.submission.receipt.account.passwordManaged ? 'Nucleas manages the password securely; you can recover access through this inbox.' : 'No password was entered.'} Account access is separate from listing completion.</p> : stop ? <p>No password was generated or entered by Nucleas during this attempt.</p> : null}
        {navigationRetries.length > 0 && <p>Retried the page lookup {navigationRetries.length} {navigationRetries.length === 1 ? 'time' : 'times'} after gateway errors (HTTP {[...new Set(navigationRetries.map(retry => retry.status))].join(', ')}).</p>}
        {!!o.submission?.receipt?.operator?.length && <details className="text-sm">
            <summary className="cursor-pointer font-medium">How the browser worked · {o.submission.receipt.operator.length} decisions</summary>
            <ol className="mt-2 space-y-2">{o.submission.receipt.operator.map((event,index)=>
                <li key={index}>
                    <b>Step {event.step}</b> · {event.method==='human'?'Requested help':event.method==='vision'?'Visual check':event.method==='learned'?'Verified pattern':'Form controls'} · {event.executed.replaceAll('_',' ')}
                    <div>{event.outcome} · {event.costMicros===null?'Cost unavailable':event.costMicros===0?'Free':'$'+(event.costMicros/1e6).toFixed(4)}</div>
                    {event.visual && <div>Visual suggestion · {event.visual}{event.method!=='vision'?' (not applied)':''}</div>}
                </li>)}</ol>
        </details>}
        {o.submission?.receipt?.learning && <p>Directory learning: reused knowledge for {o.submission.receipt.learning.reused} matching {o.submission.receipt.learning.reused===1?'form':'forms'}; learned {o.submission.receipt.learning.learned} verified {o.submission.receipt.learning.learned===1?'step':'steps'}.{o.submission.receipt.learning.unavailable?' Some learning could not be loaded or saved during this attempt.':''}</p>}
        <p>{o.submission?.message}</p>{o.submission?.receipt?.confirmation && <p>{o.submission.receipt.confirmation}</p>}{o.note && <p>{o.note}</p>}{o.verificationMessage && <p>{o.verificationMessage}</p>}{o.liveLinkUrl && <a className="block break-all underline" href={o.liveLinkUrl} target="_blank" rel="noreferrer">{o.liveLinkUrl}</a>}
        {o.submission?.receipt?.steps?.length ? <ol className="list-decimal space-y-1 pl-5">{o.submission.receipt.steps.map(step => <li key={step.number}>{step.kind === 'continue' ? step.outcome === 'not_advanced' ? 'Tried to continue; next step not confirmed' : 'Continued to next step' : step.outcome === 'unconfirmed' ? 'Activated form; completion not confirmed' : 'Destination confirmed receipt'}{step.fields.length ? ` · ${step.fields.join(', ')}` : ''}</li>)}</ol> : null}
        {o.submission?.receipt?.modelPath?.length ? <ModelPath run={{ modelPath: o.submission.receipt.modelPath, costMicros: o.submission.receipt.costMicros ?? 0 }} /> : null}
        {!!o.previousSubmissions?.length && <div className="space-y-2"><h5 className="font-semibold">Previous attempts ({o.previousSubmissions.length})</h5>{o.previousSubmissions.map((attempt, index) => <details key={`${attempt.retryAllowedAt}-${index}`} className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer">Attempt {index + 1} · retry allowed {new Date(attempt.retryAllowedAt).toLocaleString()}</summary>
            <div className="mt-3 space-y-2">
                <p>{attempt.submission.message}</p>
                <SubmissionActions actions={attempt.submission.receipt?.actions} />
                {(attempt.submission.contact?.email ?? attempt.submission.receipt?.submissionContact?.email) && <p className="break-all">Submission email: {attempt.submission.contact?.email ?? attempt.submission.receipt?.submissionContact?.email}</p>}
                {attempt.startedAt && <p>Started {new Date(attempt.startedAt).toLocaleString()}{attempt.finishedAt ? ` · ended ${new Date(attempt.finishedAt).toLocaleString()}` : ''}</p>}
                {attempt.submission.receipt?.stop && <><p>Stopped at step {attempt.submission.receipt.stop.step} · {attempt.submission.receipt.stop.title}</p><ul className="list-disc space-y-1 pl-5">{attempt.submission.receipt.stop.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul></>}
                {attempt.submission.receipt?.steps?.length ? <ol className="list-decimal space-y-1 pl-5">{attempt.submission.receipt.steps.map(step => <li key={step.number}>Step {step.number} · {(step.outcome ?? 'recorded').replaceAll('_', ' ')}{step.fields.length ? ` · ${step.fields.join(', ')}` : ''}</li>)}</ol> : null}
                {attempt.submission.receipt?.modelPath?.length ? <ModelPath run={{ modelPath: attempt.submission.receipt.modelPath, costMicros: attempt.submission.receipt.costMicros ?? 0 }} /> : null}
            </div>
        </details>)}</div>}
    </div>;
}

export default function OpportunityTracker({ job, onChange, focusId, runId }: { job: JobView; onChange: (job: JobView) => void; focusId?: string; runId?: string }) {
    const [support, setSupport] = useState<LinkSubmissionSupport | null>(null), [check, setCheck] = useState(0);
    const focused = job.opportunities.find(o => o.id === focusId);
    const [filter, setFilter] = useState<'current' | 'saved' | 'history'>(() =>
        focused && opportunityInView(focused,'saved') ? 'saved' : focused && opportunityInView(focused,'history') ? 'history' : 'current');
    const [picked, pick] = useState(focusId);
    const [tracking, track] = useState<string>();
    useEffect(() => {
        const controller = new AbortController();
        void fetch('/api/os/link-submission', { signal: controller.signal, cache: 'no-store' }).then(async response => { if (!response.ok) throw Error(); return response.json(); }).then(data => { if (!controller.signal.aborted) setSupport(data); }).catch(() => { if (!controller.signal.aborted) setSupport({ available: false, message: 'Automatic submission is unavailable. You can prepare the entry manually.' }); });
        return () => controller.abort();
    }, [check]);
    const inProgress = (o:LinkOpportunityView) => ['queued','submitting','needs_human','uncertain'].includes(o.submission?.state ?? '') || Boolean(o.submission?.receipt?.handoff);
    const current = job.opportunities.filter(o => opportunityInView(o, filter, {runId}));
    if (filter==='current') current.sort((a,b)=>Number(inProgress(b))-Number(inProgress(a)));
    const active = job.opportunities.find(o => o.id === tracking && ['submitted','live','approved'].includes(o.status));
    const selected = active ?? current.find(o=>o.id===picked) ?? current[0];
    const choices = active && !current.includes(active) ? [active,...current] : current;
    useEffect(()=>{
        if (selected && inProgress(selected) && filter==='current') track(selected.id);
    },[selected,filter]);
    const choose = (id?:string) => { track(undefined); pick(id); };
    return <section className="space-y-3" aria-label="Link opportunities">
        <nav className="surface-segments" aria-label="Opportunity filter">
            {(['current','saved','history'] as const).map(value => <button key={value} type="button" aria-pressed={filter === value}
                onClick={() => { choose(undefined); setFilter(value); }}>
                {value === 'current' ? 'Current' : value === 'saved' ? 'Saved' : 'History'}
            </button>)}
        </nav>
        {!selected && <p className="text-sm text-text-secondary">{filter === 'current' ? 'No listings waiting for review.' : 'Nothing here yet.'}</p>}
        {choices.length > 1 && selected && <label className="flex items-center gap-3 text-sm">Directory
            <select className="ui-control min-w-0 flex-1" value={selected.id} onChange={event=>choose(event.target.value)}>
                {choices.map((o,i)=><option key={o.id} value={o.id}>{i+1} of {choices.length} · {o.opportunityUrl.replace(/^https?:\/\//,'').split('/')[0]} · {LABEL[o.status]}</option>)}
            </select></label>}
        {selected && <OpportunityCard key={selected.id} job={job} opportunity={selected} support={support} onCheckSupport={() => setCheck(n => n + 1)}
            onChange={next=>{
                const updated = next.opportunities.find(o=>o.id===selected.id);
                if(updated && (inProgress(updated) || updated.status==='submitted' || updated.status==='approved')) track(updated.id);
                else track(undefined);
                onChange(next);
            }} />}
    </section>;
}
