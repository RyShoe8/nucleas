'use client';
import FixErrorButton from './FixErrorButton';
import { useEffect, useState } from 'react';
import { post, Results, ModelPath, type JobView, type LinkOpportunityView } from './JobPrimitives';
import type { LinkOpportunityStatus } from '@/lib/models/LinkOpportunity';
import type { LinkSubmissionSupport } from '@/lib/jobs/linkSubmissionSupport';
import { linkSubmissionPacket } from '@/lib/jobs/linkSubmission';
import { opportunityEvidence, opportunityInView } from './linkAttention';
import LinkSubmission from './LinkSubmission';
import SubmissionContactEditor from './SubmissionContactEditor';
import RemoveWorkResult from './RemoveWorkResult';
import SubmissionBrowser from './SubmissionBrowser';

const LABEL: Record<LinkOpportunityStatus, string> = { recommended: 'Ready to review', saved: 'Saved for later', approved: 'Ready to submit', rejected: 'Rejected', submitted: 'Submitted', live: 'Live', submission_rejected: 'Declined by site', removed: 'Link removed', expired: 'Expired', nonexistent: 'Unavailable' };
const ACTIONABLE = ['recommended', 'saved', 'approved', 'rejected', 'submission_rejected'];

function OpportunityCard({ job, opportunity: o, support, onCheckSupport, onChange }: {
    job: JobView; opportunity: LinkOpportunityView; support: LinkSubmissionSupport | null;
    onCheckSupport: () => void; onChange: (job: JobView) => void;
}) {
    const [prepared, setPrepared] = useState(o.submission?.state === 'manual');
    useEffect(() => { if (o.submission?.state === 'manual') setPrepared(true); }, [o.submission?.state]);
    const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState('');
    const [pageUrl, setPageUrl] = useState(o.liveLinkUrl ?? '');
    const [editingContact, setEditingContact] = useState(false);
    const inflight = ['queued', 'submitting'].includes(o.submission?.state ?? '');
    const uncertain = o.submission?.state === 'uncertain';
    const retained = !!o.submission?.receipt?.handoff && new Date(o.submission.receipt.handoff.expiresAt).getTime() > Date.now();
    const pendingStep = uncertain && o.submission?.receipt?.stop?.pendingStep;
    const canAct = job.canManage && ACTIONABLE.includes(o.status) && !inflight;
    // Sites that showed a CAPTCHA or refused automated readers need a person for that step; Submit pauses in the retained browser for it.
    const manualOnly = o.values.submission_mode === 'manual' || (o.submission?.state === 'manual' && [o.submission.message, ...(o.submission.receipt?.stop?.reasons ?? [])].some(reason => /captcha|security challenge|HTTP 403/i.test(reason ?? '')));
    const canSend = canAct && !retained && !uncertain && (!o.submission || o.submission.state === 'manual') && o.values.listing_cost !== 'paid';
    const canAllowRetry = canAct && !retained && uncertain && o.values.listing_cost !== 'paid';
    const historical = inflight || uncertain || ['submitted', 'live'].includes(o.status);
    const submissionEmail = historical ? o.submission?.contact?.email ?? o.submission?.receipt?.submissionContact?.email : job.submissionContact?.email;
    const packet = linkSubmissionPacket(job.companyName, o, submissionEmail);
    const run = job.runs.find(r => r.id === o.runId);
    const evidence = run ? opportunityEvidence(run, o) : undefined;
    const navigationRetries = o.submission?.receipt?.navigationRetries ?? [];
    const oldWorkerNotice = /worker.*(?:update|listing-submission)/i.test(o.submission?.message ?? '');
    const manualMessage = oldWorkerNotice
        ? support?.available ? 'Automatic submission is available again. Choose Submit to retry, or finish manually below.' : 'Automatic submission needs a worker update. Use the prepared entry below to submit manually.'
        : o.submission?.message || 'Finish on the destination site using the prepared entry below.';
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
    let host = o.opportunityUrl;
    try { host = new URL(o.opportunityUrl).hostname.replace(/^www\./, ''); } catch { /* Keep saved destination. */ }
    return <article data-opportunity-id={o.id} className="space-y-4 rounded-xl border border-border p-3 sm:p-5">
        <header className="flex flex-wrap items-start gap-2"><div className="min-w-0 flex-1"><a href={packet.page ?? undefined} target="_blank" rel="noreferrer" className="break-words text-lg font-semibold underline decoration-border underline-offset-4">{host} ↗</a><p className="mt-1 text-xs text-text-secondary">{String(o.values.opportunity_type ?? 'Link listing')}{packet.price ? ` · ${packet.price}` : ''}</p></div><span className="rounded-full border border-border px-2 py-1 text-xs">{inflight ? 'Submitting' : uncertain && !['submitted', 'live'].includes(o.status) ? pendingStep ? 'Needs completion' : 'Completion unconfirmed' : manualOnly && o.status === 'approved' ? 'Needs a human step' : LABEL[o.status]}</span></header>
        <div className="sticky top-0 z-10 flex flex-wrap gap-2 border-b border-border bg-background py-2" aria-label={`Actions for ${host}`}>
            {canAllowRetry && <button type="button" className="ui-button-primary whitespace-normal text-left" disabled={!!busy} title="After checking the destination, allow a new attempt. This restores Submit without sending anything." onClick={() => void mutate('allow_retry', { action: 'allow_submission_retry', checked: true, expectedUpdatedAt: o.updatedAt })}>{busy === 'allow_retry' ? 'Allowing another attempt…' : 'I checked—allow another attempt'}</button>}
            {o.status !== 'nonexistent' && <button type="button" className="ui-button-primary" aria-expanded={prepared} onClick={() => setPrepared(p => !p)}>{prepared ? 'Hide prepared entry' : 'Prepare'}</button>}
            {canSend && <button type="button" className="ui-button-primary" disabled={!!busy || !support?.available || !job.submissionContact} title={!job.submissionContact ? 'Set the submission email and inbox first' : support?.message ?? 'Checking automatic submission'} onClick={() => void mutate('submit', { action: 'submit_opportunity' })}>{busy === 'submit' ? 'Submitting…' : 'Submit'}</button>}
            {canAct && o.status !== 'saved' && <button type="button" className="ui-button" disabled={!!busy} onClick={() => update('saved')}>Save for later</button>}
            {canAct && o.status !== 'rejected' && <button type="button" className="ui-button" disabled={!!busy} onClick={() => update('rejected')}>Reject</button>}
            {canAct && <button type="button" className="ui-button" disabled={!!busy} onClick={() => update('submitted')}>Mark as submitted</button>}
            {job.canManage && !inflight && ['saved', 'rejected'].includes(o.status) && <RemoveWorkResult jobId={job.id} id={o.id} kind="opportunity" label={host} onChange={onChange} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
            <span className="break-all">{historical ? 'Submission email' : 'Submit using'}: {submissionEmail ?? (historical ? 'Not recorded for this attempt' : 'Not configured')}</span>
            {job.canManage && <button type="button" className="ui-button" aria-expanded={editingContact} onClick={() => setEditingContact(value => !value)}>{editingContact ? 'Close email settings' : job.submissionContact ? 'Change email' : 'Set submission email'}</button>}
        </div>
        {editingContact && <SubmissionContactEditor job={job} onChange={onChange} onSaved={() => setEditingContact(false)} />}
        {(error || (o.submission?.receipt?.stop && ['manual','uncertain'].includes(o.submission.state))) && <FixErrorButton jobId={job.id} runId={o.runId} opportunityId={o.id} error={error || undefined} />}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        {manualOnly && !historical && !retained && <p role="status" className="text-sm text-amber-300">{String(o.values.submission_mode_reason ?? 'This site showed a CAPTCHA or blocked automated browsers.')} Expect a human step: complete it in the retained browser after Submit, or open the site, paste the prepared entry and choose Mark as submitted.</p>}
        {retained && canAct && <SubmissionBrowser opportunityId={o.id} onChange={() => { void fetch(`/api/os/jobs/${job.id}`).then(r => r.json()).then(data => { if (data.job) onChange(data.job); }); }} />}
        {o.submission?.receipt?.progress && <p className="text-sm font-medium">Progress: {{ details_entered: 'Details entered — not submitted', account_created: 'Account access established — listing not confirmed', awaiting_moderation: 'Awaiting directory moderation', receipt_confirmed: 'Receipt confirmed — publication not yet verified' }[o.submission.receipt.progress]}</p>}
        {inflight ? <p role="status" className="text-sm text-sky-300">Submission in progress. This page will update when the destination responds.</p>
            : uncertain ? <p role="status" className="text-sm text-amber-300">{pendingStep ? 'The site opened another form; completion was not confirmed. Earlier steps may have saved details.' : 'Completion was not confirmed. The site may have saved details from this attempt.'} {canAllowRetry ? 'Check the destination for an existing or pending listing before allowing another attempt. This restores Submit and keeps the previous receipt; nothing is sent until you choose Submit.' : 'Check the existing entry before starting again; automatic retries are blocked.'}</p>
            : o.status === 'submitted' || o.status === 'live' ? <p role="status" className="text-sm text-emerald-400">{o.status === 'live' ? 'The live link has been verified.' : 'Submission recorded. No further submission is needed.'}</p>
            : o.submission?.state === 'manual' && !o.submission.receipt?.stop ? <p role="status" className="text-sm text-amber-300">{manualMessage}{canSend && !support?.available && <button type="button" className="ml-2 underline" onClick={onCheckSupport}>Check again</button>}</p> : null}
        {canSend && !support?.available && o.submission?.state !== 'manual' && <p className="text-xs text-text-secondary">{support?.message ?? 'Checking whether automatic submission is available…'}{support && <button type="button" className="ml-2 underline" onClick={onCheckSupport}>Check again</button>}</p>}
        {canAct && o.values.listing_cost === 'paid' && <p className="text-xs text-text-secondary">Paid listing: prepare the entry here and complete payment on the destination site.</p>}
        {o.submission?.receipt?.stop && ['manual','uncertain'].includes(o.submission.state) && <section className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm" aria-label="Why submission stopped">
            <h4 className="font-semibold">Stopped at step {o.submission.receipt.stop.step}{o.submission.receipt.stop.title ? ` · ${o.submission.receipt.stop.title}` : ''}</h4>
            <ul className="list-disc space-y-1 pl-5">{o.submission.receipt.stop.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul>
            {o.submission.receipt.stop.alerts.length > 0 && <p><strong>The site says:</strong> {o.submission.receipt.stop.alerts.join(' ')}</p>}
            <p className="text-text-secondary">{o.submission.state === 'uncertain' ? 'The site may have received data. Check it before resubmitting.' : 'Continue manually with the prepared entry below, then mark it submitted after the site confirms receipt.'}</p>
            {!prepared && <button type="button" className="ui-button" onClick={() => setPrepared(true)}>Show prepared entry</button>}
        </section>}
        {o.status === 'nonexistent' && <p className="text-sm text-amber-300">Excluded from submissions: {o.verificationMessage || o.note || 'The researched submission page was unavailable.'}</p>}
        {Boolean(evidence?.issues.length) && <p className="text-sm text-amber-300">This candidate has {evidence!.issues.length} unresolved check{evidence!.issues.length === 1 ? '' : 's'}. Review Research & evidence before submitting.</p>}
        {prepared ? <>
            <LinkSubmission companyName={job.companyName} opportunity={o} canSubmit={canAct && !uncertain} submissionEmail={submissionEmail} observedUrl={o.submission?.receipt?.stop?.url} />
            {job.canManage && [...ACTIONABLE, 'submitted'].includes(o.status) && !inflight && <label className="block text-xs text-text-secondary">Submitted page URL (optional)<input aria-label="Submitted page URL" type="url" className="ui-control mt-1 w-full" value={pageUrl} onChange={e => setPageUrl(e.target.value)} placeholder="https://…" />{o.status === 'submitted' && pageUrl.trim() !== (o.liveLinkUrl ?? '') && <button className="ui-button mt-2" disabled={!!busy || !pageUrl.trim()} onClick={() => update('submitted')}>Save page URL</button>}</label>}
        </> : packet.description && <p className="line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">{packet.description}</p>}
        <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Research & evidence</summary><div className="mt-4 space-y-4">{evidence ? <Results job={job} run={evidence} /> : <><p className="whitespace-pre-wrap">{String(o.values.strategic_reason ?? o.values.relevance_evidence ?? '')}</p><p className="whitespace-pre-wrap">{String(o.values.requirements ?? '')}</p>{o.sources.map(url => <a key={url} className="block break-all underline" href={url} target="_blank" rel="noreferrer">{url}</a>)}</>}</div></details>
        {(o.submission || o.verificationMessage || o.note || ['submitted', 'live', 'removed', 'submission_rejected', 'expired'].includes(o.status)) && <details className="text-sm"><summary className="cursor-pointer text-text-secondary">Receipt & tracking</summary><div className="mt-3 space-y-2">
            {(o.submission?.contact?.email ?? o.submission?.receipt?.submissionContact?.email) && <p className="break-all">Email for this attempt: {o.submission?.contact?.email ?? o.submission?.receipt?.submissionContact?.email}</p>}
            {o.submission?.receipt?.account ? <p>Directory account: {o.submission.receipt.account.email} · {{registration_sent:'Registration sent; verification not confirmed',verification_pending:'Awaiting email verification',verified:'Email verified',signed_in:'Signed in',needs_attention:'Needs attention'}[o.submission.receipt.account.status]}. {o.submission.receipt.account.passwordManaged ? 'Nucleas manages the password securely; you can recover access through this inbox.' : 'No password was entered.'} Account access is separate from listing completion.</p> : o.submission?.receipt?.stop ? <p>No password was generated or entered by Nucleas during this attempt.</p> : null}
            {navigationRetries.length > 0 && <p>Retried the page lookup {navigationRetries.length} {navigationRetries.length === 1 ? 'time' : 'times'} after gateway errors (HTTP {[...new Set(navigationRetries.map(retry => retry.status))].join(', ')}).</p>}
            {o.submission?.receipt?.learning && <p>Directory learning: reused knowledge for {o.submission.receipt.learning.reused} matching {o.submission.receipt.learning.reused===1?'form':'forms'}; learned {o.submission.receipt.learning.learned} verified {o.submission.receipt.learning.learned===1?'step':'steps'}.{o.submission.receipt.learning.unavailable?' Some learning could not be loaded or saved during this attempt.':''}</p>}
            <p>{o.submission?.message}</p>{o.submission?.receipt?.confirmation && <p>{o.submission.receipt.confirmation}</p>}{o.note && <p>{o.note}</p>}{o.verificationMessage && <p>{o.verificationMessage}</p>}{o.liveLinkUrl && <a className="block break-all underline" href={o.liveLinkUrl} target="_blank" rel="noreferrer">{o.liveLinkUrl}</a>}
            {o.submission?.receipt?.steps?.length ? <ol className="list-decimal space-y-1 pl-5">{o.submission.receipt.steps.map(step => <li key={step.number}>{step.kind === 'continue' ? step.outcome === 'not_advanced' ? 'Tried to continue; next step not confirmed' : 'Continued to next step' : step.outcome === 'unconfirmed' ? 'Activated form; completion not confirmed' : 'Destination confirmed receipt'}{step.fields.length ? ` · ${step.fields.join(', ')}` : ''}</li>)}</ol> : null}
            {o.submission?.receipt?.modelPath?.length ? <ModelPath run={{ modelPath: o.submission.receipt.modelPath, costMicros: o.submission.receipt.costMicros ?? 0 }} /> : null}
            {!!o.previousSubmissions?.length && <div className="space-y-2"><h4 className="font-semibold">Previous attempts ({o.previousSubmissions.length})</h4>{o.previousSubmissions.map((attempt, index) => <details key={`${attempt.retryAllowedAt}-${index}`} className="rounded-lg border border-border p-3">
                <summary className="cursor-pointer">Attempt {index + 1} · retry allowed {new Date(attempt.retryAllowedAt).toLocaleString()}</summary>
                <div className="mt-3 space-y-2">
                    <p>{attempt.submission.message}</p>
                    {(attempt.submission.contact?.email ?? attempt.submission.receipt?.submissionContact?.email) && <p className="break-all">Submission email: {attempt.submission.contact?.email ?? attempt.submission.receipt?.submissionContact?.email}</p>}
                    {attempt.startedAt && <p>Started {new Date(attempt.startedAt).toLocaleString()}{attempt.finishedAt ? ` · ended ${new Date(attempt.finishedAt).toLocaleString()}` : ''}</p>}
                    {attempt.submission.receipt?.stop && <><p>Stopped at step {attempt.submission.receipt.stop.step} · {attempt.submission.receipt.stop.title}</p><ul className="list-disc space-y-1 pl-5">{attempt.submission.receipt.stop.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul></>}
                    {attempt.submission.receipt?.steps?.length ? <ol className="list-decimal space-y-1 pl-5">{attempt.submission.receipt.steps.map(step => <li key={step.number}>Step {step.number} · {(step.outcome ?? 'recorded').replaceAll('_', ' ')}{step.fields.length ? ` · ${step.fields.join(', ')}` : ''}</li>)}</ol> : null}
                    {attempt.submission.receipt?.modelPath?.length ? <ModelPath run={{ modelPath: attempt.submission.receipt.modelPath, costMicros: attempt.submission.receipt.costMicros ?? 0 }} /> : null}
                </div>
            </details>)}</div>}
            {job.canManage && !inflight && <div className="flex flex-wrap gap-2">{o.liveLinkUrl && ['submitted', 'live', 'removed'].includes(o.status) && <button className="ui-button" disabled={!!busy} onClick={() => void mutate('verify', { action: 'verify_opportunity' })}>Verify link</button>}{o.status === 'submitted' && <button className="ui-button" disabled={!!busy} onClick={() => update('submission_rejected')}>Destination declined submission</button>}{o.status === 'live' && <button className="ui-button" disabled={!!busy} onClick={() => update('removed')}>Mark link removed</button>}{['removed', 'submission_rejected'].includes(o.status) && <button className="ui-button" disabled={!!busy} onClick={() => update('expired')}>Archive expired listing</button>}{o.status === 'expired' && <button className="ui-button" disabled={!!busy} onClick={() => update('saved')}>Save for later</button>}</div>}
        </div></details>}
    </article>;
}

export default function OpportunityTracker({ job, onChange, focusId, runId }: { job: JobView; onChange: (job: JobView) => void; focusId?: string; runId?: string }) {
    const [support, setSupport] = useState<LinkSubmissionSupport | null>(null), [check, setCheck] = useState(0);
    const [filter, setFilter] = useState<'current' | 'saved' | 'history'>('current');
    useEffect(() => {
        const controller = new AbortController();
        void fetch('/api/os/link-submission', { signal: controller.signal, cache: 'no-store' }).then(async response => { if (!response.ok) throw Error(); return response.json(); }).then(data => { if (!controller.signal.aborted) setSupport(data); }).catch(() => { if (!controller.signal.aborted) setSupport({ available: false, message: 'Automatic submission is unavailable. You can prepare the entry manually.' }); });
        return () => controller.abort();
    }, [check]);
    const current = job.opportunities.filter(o => opportunityInView(o, filter, { runId, focusId }));
    current.sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId));
    return <section className="space-y-3" aria-label="Link opportunities">
        {job.opportunities.length > 0 && <div className="flex flex-wrap gap-2" aria-label="Opportunity filter">{(['current', 'saved', 'history'] as const).map(value => <button key={value} type="button" className="ui-button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{value === 'current' ? 'Current' : value === 'saved' ? 'Saved for later' : 'History'}</button>)}</div>}
        {!current.length && <p className="text-sm text-text-secondary">{filter === 'current' ? 'No verified opportunity is ready to submit. Excluded candidates remain in History.' : 'No opportunities in this view.'}</p>}
        {current.map(o => <OpportunityCard key={o.id} job={job} opportunity={o} support={support} onCheckSupport={() => setCheck(n => n + 1)} onChange={onChange} />)}
    </section>;
}
