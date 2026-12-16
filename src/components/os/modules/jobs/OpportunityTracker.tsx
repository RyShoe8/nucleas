'use client';
import FixErrorButton from './FixErrorButton';
import { useEffect, useState } from 'react';
import { post, Results, ModelPath, type JobView, type LinkOpportunityView } from './JobPrimitives';
import type { LinkOpportunityStatus } from '@/lib/models/LinkOpportunity';
import type { LinkSubmissionSupport } from '@/lib/jobs/linkSubmissionSupport';
import { linkSubmissionPacket, manualSubmissionPage } from '@/lib/jobs/linkSubmission';
import { opportunityEvidence, opportunityInView } from './linkAttention';
import LinkSubmission, { LocalFormButton } from './LinkSubmission';
import RemoveWorkResult from './RemoveWorkResult';
import SubmissionBrowser, { SubmissionMonitor } from './SubmissionBrowser';
import { linkRelevance } from '@/lib/jobs/linkRelevance';
import { QuickFields } from './QuickFields';
import SubmissionContactEditor from './SubmissionContactEditor';
import { isSubmissionInboxError } from '@/lib/submissions/contact';

const LABEL: Record<LinkOpportunityStatus, string> = { recommended: 'Ready to review', saved: 'Saved for later', approved: 'Ready to submit', rejected: 'Rejected', submitted: 'Submitted', live: 'Approved · live', submission_rejected: 'Declined by site', removed: 'Link removed', expired: 'Expired', nonexistent: 'Unavailable' };
const ACTIONABLE = ['recommended', 'saved', 'approved', 'rejected', 'submission_rejected'];

/** One plain sentence for the person's single manual step. */
export function humanStep(reasons: string[] = [], nextAction = ''): string {
    const text = reasons.join(' ');
    if (/captcha|security (?:check|challenge)|turnstile|verify you are human/i.test(text)) return 'Solve the CAPTCHA or security check on the page.';
    if (/sign.?in|log.?in|password/i.test(text)) return 'Sign in or set the password the site asks for.';
    return reasons[0] || nextAction.trim() || 'Finish the step the site is waiting on.';
}

function Steps({ children }: { children: React.ReactNode }) {
    return <ol className="space-y-3">{children}</ol>;
}
function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
    return <li className="flex gap-3"><span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">{n}</span><div className="min-w-0 flex-1 space-y-2"><p className="text-sm font-medium">{title}</p>{children}</div></li>;
}

function OpportunityCard({ job, opportunity: o, support, onCheckSupport, onChange }: {
    job: JobView; opportunity: LinkOpportunityView; support: LinkSubmissionSupport | null;
    onCheckSupport: () => void; onChange: (job: JobView) => void;
}) {
    const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState('');
    const [pageUrl, setPageUrl] = useState(o.liveLinkUrl ?? '');
    const state = o.submission?.state;
    const [localActive,setLocalActive] = useState(false);
    const [openOnHandoff,setOpenOnHandoff] = useState(false);
    const [fixInbox, setFixInbox] = useState(false);
    useEffect(()=>{if(state==='queued')setOpenOnHandoff(false);},[state]);
    useEffect(() => {
        if (!localActive) return;
        const controller = new AbortController();
        const refresh = async () => {
            try {
                const response = await fetch('/api/os/jobs/'+job.id,{cache:'no-store', signal:controller.signal});
                if (!response.ok) return;
                const data = await response.json();
                if (data.job && !controller.signal.aborted) onChange(data.job);
            } catch { /* Retry when the window regains focus. */ }
        };
        const timers=[6500,14000,30000,60000].map(ms=>window.setTimeout(refresh,ms));
        window.addEventListener('focus', refresh);
        return () => { controller.abort(); timers.forEach(id=>window.clearTimeout(id)); window.removeEventListener('focus', refresh); };
    },[localActive,job.id,onChange]);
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
    const oldWorkerNotice = /worker.*(?:update|listing-submission)/i.test(o.submission?.message ?? '');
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
    const status = needsHuman && canAct ? 'Needs you' : inflight ? 'Running' : uncertain && !done ? 'Needs a check'
        : o.status === 'live' ? o.indexedAt ? 'Live · indexed' : 'Live' : o.status === 'submitted' ? 'Submitted'
        : ['recommended', 'approved'].includes(o.status) ? 'Ready' : LABEL[o.status];
    const tone = status === 'Needs you' || status === 'Needs a check' ? 'border-sky-400/60 text-sky-300' : status === 'Running' ? 'border-primary/60 text-primary' : done ? 'border-emerald-400/60 text-emerald-300' : 'border-border';

    // Manual path: open the site, do it there, then record it.
    const manualFlow = (first: string) => <Steps>
        <Step n={1} title="Open the site">{destination && <a className="ui-button-primary" href={destination} target="_blank" rel="noopener noreferrer" onClick={() => void navigator.clipboard?.writeText(packet.entryText).catch(() => {})}>Open {host} ↗</a>}</Step>
        <Step n={2} title={first}><QuickFields companyName={job.companyName} opportunity={o} submissionEmail={submissionEmail} /></Step>
        <Step n={3} title="Come back and record it">{markSubmitted}</Step>
    </Steps>;

    let next: React.ReactNode = null;
    if (o.status === 'nonexistent') next = <p className="text-sm text-amber-300">Excluded: {o.verificationMessage || o.note || 'The researched submission page was unavailable.'}</p>;
    else if (state==='submitting' && job.canManage) next = <SubmissionMonitor opportunityId={o.id} onControlRequested={()=>setOpenOnHandoff(true)} onFinished={() => { setOpenOnHandoff(true); void fetch(`/api/os/jobs/${job.id}`).then(r => r.json()).then(data => { if (data.job) onChange(data.job); }); }}/>;
    else if (inflight) next = <p role="status" className="text-sm text-sky-300">The bot is submitting this now. This page updates when the site responds.</p>;
    else if (done) next = <p role="status" className="text-sm text-emerald-400">{o.status === 'live' ? 'The live link has been verified. Nothing to do.' : o.submission?.receipt?.progress === 'awaiting_moderation' ? 'Submitted · awaiting directory approval.' : 'Submitted. The bot checks for the live link.'}</p>;
    else if (!canAct) next = null;
    else if (needsHuman && retained) next = <SubmissionBrowser openOnHandoff={openOnHandoff} opportunityId={o.id} report={o.submission?.receipt?.fieldReport} alerts={stop?.alerts} handoffCount={o.submission?.receipt?.handoffCount} humanStep={humanStep(stop?.reasons, stop?.nextAction)} onChange={() => { void fetch(`/api/os/jobs/${job.id}`).then(r => r.json()).then(data => { if (data.job) onChange(data.job); }); }} />;
    else if (needsHuman && !canSend) next = manualFlow(`${humanStep(stop?.reasons, stop?.nextAction)} Then fill the form and submit it.`);
    else if (retained) next = <SubmissionBrowser openOnHandoff={openOnHandoff} opportunityId={o.id} report={o.submission?.receipt?.fieldReport} alerts={stop?.alerts} handoffCount={o.submission?.receipt?.handoffCount} humanStep={stop ? humanStep(stop.reasons, stop.nextAction) : 'Finish the step the site is waiting on.'} onChange={() => { void fetch(`/api/os/jobs/${job.id}`).then(r => r.json()).then(data => { if (data.job) onChange(data.job); }); }} />;
    else if (uncertain) next = <><p role="status" className="text-sm">{o.submission?.message}</p><Steps>
        <Step n={1} title="Check whether the site already has this entry">{destination && <a className="ui-button" href={destination} target="_blank" rel="noopener noreferrer">Open {host} ↗</a>}</Step>
        <Step n={2} title={canAllowRetry ? 'If it is not there, let the bot try again' : 'If it is there, record it'}>{canAllowRetry ? <button type="button" className="ui-button-primary" disabled={!!busy} onClick={() => void mutate('allow_retry', { action: 'allow_submission_retry', checked: true, expectedUpdatedAt: o.updatedAt })}>{busy === 'allow_retry' ? 'Allowing…' : 'Allow another attempt'}</button> : markSubmitted}</Step>
    </Steps></>;
    else if (paid) next = manualFlow('Pay and fill the form on the site (paid listing)');
    else if (canSend && packet.page) next = <div className="space-y-3">
        <div className="flex flex-wrap items-start gap-2"><LocalFormButton auto={support?.available===true} canExecute={!!job.submissionContact && o.values.listing_cost==='free' && ['approved','saved','recommended'].includes(o.status)} opportunityId={o.id} disabled={!!busy || localActive} onActive={setLocalActive} />{markSubmitted}</div>
        <p className="text-xs text-text-secondary">{support?.available?'Submit tries your signed-in browser first. If the extension is unavailable, the remote worker takes over.':'Submit uses your signed-in browser.'} Fill leaves submission to you.</p>
        {stop?.reasons?.length ? <p className="text-sm">{humanStep(stop.reasons, stop.nextAction)}</p> : null}
        {localActive ? <button type="button" className="ui-button" onClick={()=>setLocalActive(false)}>I closed the local form without sending</button> : null}
    </div>;
    else if (state === 'manual' || (canSend && support && !support.available)) next = <div className="space-y-3">
        <p className="text-sm text-text-secondary">{oldWorkerNotice || !o.submission ? support?.available ? 'Automatic submission is available again.' : support?.message ?? 'Automatic submission is unavailable right now.' : o.submission?.message || 'The bot could not finish this one.'}{!support?.available && <button type="button" className="ml-2 underline" onClick={onCheckSupport}>Check again</button>}</p>
        {support?.available && canSend ? <button type="button" className="ui-button-primary" disabled={!!busy || !job.submissionContact} onClick={() => void mutate('submit', { action: 'submit_opportunity' })}>{busy === 'submit' ? 'Submitting…' : 'Submit'}</button> : manualFlow('Fill the form and submit it')}
    </div>;
    else if (canSend) next = <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="ui-button-primary" disabled={!!busy || !support?.available || !job.submissionContact} onClick={() => void mutate('submit', { action: 'submit_opportunity' })}>{busy === 'submit' ? 'Submitting…' : 'Submit'}</button>
        <p className="min-w-0 flex-1 text-xs text-text-secondary">{!job.submissionContact ? 'Set the submission email in Settings first.' : !support ? 'Checking automatic submission…' : 'The bot fills in and submits the form. If the site asks for a human check, it comes back here as Needs you.'}</p>
    </div>;

    // Everything that is not the next step lives in one small menu.
    const more: React.ReactNode[] = [];
    if(canSend&&packet.page&&support?.available&&job.submissionContact&&!localActive)more.push(<button key="worker" type="button" className="ui-button" disabled={!!busy} onClick={()=>void mutate('submit',{action:'submit_opportunity'})}>Submit with remote worker</button>);
    if (canAct && o.status !== 'saved') more.push(<button key="save" type="button" className="ui-button" disabled={!!busy} onClick={() => update('saved')}>Save for later</button>);
    if (canAct && o.status !== 'rejected') more.push(<button key="reject" type="button" className="ui-button" disabled={!!busy} onClick={() => update('rejected')}>Reject</button>);
    if (canAct && !(canSend && packet.page) && !needsHuman && !(uncertain && !canAllowRetry && !retained) && state !== 'manual' && !paid) more.push(<button key="mark" type="button" className="ui-button" disabled={!!busy} onClick={() => update('submitted')}>Mark as submitted</button>);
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
                <a href={packet.page ?? undefined} target="_blank" rel="noreferrer" className="break-words text-lg font-semibold underline decoration-border underline-offset-4">{host} ↗</a>
                <p className="mt-1 line-clamp-1 text-xs text-text-secondary">{String(o.values.opportunity_type ?? 'Link listing').replace(/\s*\(.*\)$/, '')}{packet.price ? ` · ${o.values.listing_cost === 'paid' ? 'paid' : 'free'}` : ''}</p>
                {startedAt && <time dateTime={startedAt} className="mt-1 block text-xs tabular-nums text-text-secondary">
                    Run · {new Date(startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </time>}
            </div>
            <span className={`rounded-full border px-2 py-1 text-xs ${tone}`}>{status}</span>
            {more.length > 0 && <details className="relative"><summary className="ui-button cursor-pointer list-none" aria-label={`More actions for ${host}`}>More ▾</summary><div className="absolute right-0 z-20 mt-1 flex w-48 flex-col gap-1 rounded-lg border border-border bg-background p-2 shadow-xl [&_.ui-button]:w-full [&_.ui-button]:justify-start">{more}</div></details>}
        </header>
        {relevance.needsDirectoryReview && !done && <p className="text-sm text-text-secondary">Audience fit: {relevance.score}/100. Review the fit before submitting.</p>}
        {next && <section aria-label={`Next step for ${host}`} className="space-y-3 rounded-lg border border-border bg-background-elevated/40 p-3 sm:p-4">
            {next}
            {checks > 0 && !done && !inflight && <p className="text-xs text-amber-300">{checks} research check{checks === 1 ? '' : 's'} did not pass. See Details before submitting.</p>}
        </section>}
        {error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-red-400">{error}</p>{isSubmissionInboxError(error) ? <button type="button" className="ui-button" aria-expanded={fixInbox} onClick={() => setFixInbox(open => !open)}>Fix Error</button> : <FixErrorButton jobId={job.id} runId={o.runId} opportunityId={o.id} error={error} />}</div>}
        {error && fixInbox && isSubmissionInboxError(error) && <div className="space-y-2"><SubmissionContactEditor job={job} onChange={onChange} onSaved={() => { setFixInbox(false); setError(''); }} /><p className="text-xs text-text-secondary">After the inbox shows as connected, choose Submit again.</p></div>}
        {!error && stop && state === 'manual' && <div className="flex flex-wrap items-center gap-2 text-sm"><p className="min-w-0 flex-1 text-amber-300">Stopped at step {stop.step}: {stop.reasons[0] ?? stop.title}</p><FixErrorButton jobId={job.id} runId={o.runId} opportunityId={o.id} /></div>}
        <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Details</summary><div className="mt-4 space-y-6">
            {o.status !== 'nonexistent' && <LinkSubmission companyName={job.companyName} opportunity={o} opportunityId={o.id} canSubmit={canSend} submissionEmail={submissionEmail} observedUrl={stop?.url} />}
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
        {stop && <><p>Stopped at step {stop.step}{stop.title ? ` · ${stop.title}` : ''}</p><ul className="list-disc space-y-1 pl-5">{stop.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>{stop.alerts.length > 0 && <p><strong>The site says:</strong> {stop.alerts.join(' ')}</p>}</>}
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
    const needsYou = job.opportunities.filter(o => o.submission?.state === 'needs_human' && ACTIONABLE.includes(o.status)).length;
    const [filter, setFilter] = useState<'needs' | 'current' | 'saved' | 'history'>(needsYou ? 'needs' : 'current');
    useEffect(() => {
        const controller = new AbortController();
        void fetch('/api/os/link-submission', { signal: controller.signal, cache: 'no-store' }).then(async response => { if (!response.ok) throw Error(); return response.json(); }).then(data => { if (!controller.signal.aborted) setSupport(data); }).catch(() => { if (!controller.signal.aborted) setSupport({ available: false, message: 'Automatic submission is unavailable. You can prepare the entry manually.' }); });
        return () => controller.abort();
    }, [check]);
    useEffect(()=>{if(filter==='needs' && !needsYou)setFilter('current');},[filter,needsYou]);
    const current = job.opportunities.filter(o => filter === 'needs' ? o.id === focusId || o.submission?.state === 'needs_human' && ACTIONABLE.includes(o.status) : opportunityInView(o, filter, { runId, focusId }));
    current.sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId));
    return <section className="space-y-3" aria-label="Link opportunities">
        {job.opportunities.length > 0 && <div className="flex flex-wrap gap-2" aria-label="Opportunity filter">{(['needs', 'current', 'saved', 'history'] as const).filter(value => value !== 'needs' || needsYou > 0).map(value => <button key={value} type="button" className="ui-button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'needs' ? `Needs you (${needsYou})` : value === 'current' ? 'Current' : value === 'saved' ? 'Saved for later' : 'History'}</button>)}</div>}
        {!current.length && <p className="text-sm text-text-secondary">{filter === 'needs' ? 'Nothing needs you right now.' : filter === 'current' ? 'No verified opportunity is ready to submit. Excluded candidates remain in History.' : 'No opportunities in this view.'}</p>}
        {current.map(o => <OpportunityCard key={o.id} job={job} opportunity={o} support={support} onCheckSupport={() => setCheck(n => n + 1)} onChange={onChange} />)}
    </section>;
}
