'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { useEffect, useState } from 'react';
import { beginDesktopConnection, useConnectionFinished } from '@/lib/os/desktopConnectionFlow';
import { submissionContactSchema, type SubmissionContact, type SubmissionInbox } from '@/lib/submissions/contact';
import { post } from './JobPrimitives';
import type { JobView } from '@/lib/jobs/jobs';

export const EMPTY_SUBMISSION_CONTACT: SubmissionContact = { email: '', inboxKind: 'watch', inboxId: '' };

/** Select an existing connection; OAuth opens separately so the unfinished job stays here. */
export function SubmissionContactFields({ companyId, value, onChange, onReady, disabled = false }: {
    companyId: string;
    value: SubmissionContact;
    onChange: (value: SubmissionContact) => void;
    onReady: (ready: boolean) => void;
    disabled?: boolean;
}) {
    const [inboxes, setInboxes] = useState<SubmissionInbox[]>([]);
    const [revision, setRevision] = useState(0);
    const [finished, setFinished] = useState({ companyId: '', revision: -1 });
    const [error, setError] = useState('');
    const [loadedCompany, setLoadedCompany] = useState('');
    const loading = finished.companyId !== companyId || finished.revision !== revision;
    const refresh = () => { setRevision(n => n + 1); setError(''); };
    useConnectionFinished(result => { refresh(); if (result.error) setError(result.message); });
    useEffect(() => {
        window.addEventListener('focus', refresh);
        return () => window.removeEventListener('focus', refresh);
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        void fetch(`/api/os/jobs/submission-inboxes?companyId=${encodeURIComponent(companyId)}`, { cache: 'no-store', signal: controller.signal })
            .then(async response => {
                const body = await response.json();
                if (!response.ok) throw Error(body.error ?? 'Could not load connected inboxes.');
                if (!controller.signal.aborted) { setInboxes(body.inboxes ?? []); setLoadedCompany(companyId); }
            })
            .catch(problem => { if (!controller.signal.aborted) { setLoadedCompany(''); setError(problem instanceof Error ? problem.message : 'Could not load connected inboxes.'); } })
            .finally(() => { if (!controller.signal.aborted) setFinished({ companyId, revision }); });
        return () => controller.abort();
    }, [companyId, revision]);
    const selected = inboxes.find(inbox => inbox.id === value.inboxId && inbox.kind === value.inboxKind);
    const ready = !loading && !error && loadedCompany === companyId && !!selected?.connected && submissionContactSchema.safeParse(value).success;
    useEffect(() => { onReady(ready); }, [ready, onReady]);
    const selectInbox = (key: string) => {
        const inbox = inboxes.find(item => `${item.kind}:${item.id}` === key);
        if (!inbox) return onChange({ ...value, inboxId: '' });
        onChange({ email: !value.email || value.email === selected?.email ? inbox.email : value.email, inboxKind: inbox.kind, inboxId: inbox.id });
    };
    const connectUrl = `/api/os/content/gmail/start${value.email ? `?email=${encodeURIComponent(value.email)}` : ''}`;
    const reconnectUrl = selected?.kind === 'mail'
        ? `/api/os/mail/google/start?email=${encodeURIComponent(selected.email)}${selected.companyId ? `&companyId=${encodeURIComponent(selected.companyId)}` : ''}`
        : `/api/os/content/gmail/start?email=${encodeURIComponent(selected?.email ?? value.email)}`;
    return <fieldset className="min-w-0 space-y-3" disabled={disabled}>
        <legend className="mb-2 text-sm font-medium">Submission email & inbox</legend>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="min-w-0 space-y-1 text-xs"><span>Submission email</span><input className="ui-control block w-full min-w-0" type="email" autoComplete="off" maxLength={320} value={value.email} onChange={event => onChange({ ...value, email: event.target.value })} placeholder="listings@yourcompany.com" /></label>
            <label className="min-w-0 space-y-1 text-xs"><span>Inbox for replies</span><select className="ui-control block w-full min-w-0" value={value.inboxId ? `${value.inboxKind}:${value.inboxId}` : ''} onChange={event => selectInbox(event.target.value)} disabled={disabled || loading}>
                <option value="">{loading ? 'Loading inboxes…' : 'Choose a connected inbox…'}</option>
                {value.inboxId && !selected && <option value={`${value.inboxKind}:${value.inboxId}`}>Saved inbox unavailable — reconnect or choose another</option>}
                {inboxes.map(inbox => <option key={`${inbox.kind}:${inbox.id}`} value={`${inbox.kind}:${inbox.id}`}>{inbox.email} · {inbox.label}{inbox.connected ? '' : ' · Reconnect needed'}</option>)}
            </select></label>
        </div>
        <p className="text-xs text-text-secondary">Listings use this email. Choose the inbox that receives its replies; an alias is fine if it delivers there. This does not change your notification settings.</p>
        {selected && !selected.connected && <p role="status" className="text-xs text-amber-300">Reconnect this inbox before saving or submitting.</p>}
        <div className="flex flex-wrap items-center gap-2">
            {!disabled && <a className="ui-button" href={selected && !selected.connected ? reconnectUrl : connectUrl} target="_blank" rel="noopener noreferrer" onClick={beginDesktopConnection}>{selected && !selected.connected ? 'Reconnect Gmail' : 'Connect Gmail inbox'}</a>}
            <button type="button" className="ui-button" onClick={refresh} disabled={loading}>Refresh inboxes</button>
        </div>
        <p className="text-[11px] text-text-secondary">Existing Mail and inbox-scanner connections appear here. After connecting, return here and choose the inbox.</p>
        {error && <ErrorMessage className="text-xs text-red-400">{error}</ErrorMessage>}
    </fieldset>;
}

function Editor({ job, onChange, onSaved }: { job: JobView; onChange: (job: JobView) => void; onSaved?: () => void }) {
    const [value, setValue] = useState(job.submissionContact ?? EMPTY_SUBMISSION_CONTACT);
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const dirty = JSON.stringify(value) !== JSON.stringify(job.submissionContact ?? EMPTY_SUBMISSION_CONTACT);
    const save = async () => {
        const parsed = submissionContactSchema.safeParse(value);
        if (!ready || !parsed.success) return;
        setBusy(true); setError('');
        try {
            const result = await post(job.id, { action: 'link_building_settings', settings: { submissionContact: parsed.data } });
            if (!result.job || result.error) throw Error(result.error ?? 'Could not save submission email.');
            onChange(result.job);
            window.dispatchEvent(new Event('nucleas:jobs-changed'));
            onSaved?.();
        } catch (problem) { setError(problem instanceof Error ? problem.message : 'Could not save submission email.'); }
        finally { setBusy(false); }
    };
    return <section className="space-y-3 rounded-lg border border-border p-3">
        <SubmissionContactFields companyId={job.companyId} value={value} onChange={setValue} onReady={setReady} disabled={busy} />
        <p className="text-xs text-text-secondary">Changes apply to new submissions. Queued attempts and previous receipts keep the email they started with.</p>
        <button type="button" className="ui-button-primary" disabled={!ready || !dirty || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save submission email'}</button>
        {error && <ErrorMessage className="text-xs text-red-400">{error}</ErrorMessage>}
    </section>;
}

export default function SubmissionContactEditor(props: { job: JobView; onChange: (job: JobView) => void; onSaved?: () => void }) {
    if (!props.job.canManage) return <p className="text-xs text-text-secondary">Submission email: {props.job.submissionContact?.email ?? 'Not configured'}</p>;
    return <Editor key={`${props.job.id}:${JSON.stringify(props.job.submissionContact)}`} {...props} />;
}
