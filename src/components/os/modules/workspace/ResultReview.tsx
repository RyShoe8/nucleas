'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useRef, useState } from 'react';
import IdeChatMarkdown from '@/components/ide/IdeChatMarkdown';
import { canEditResult } from '@/lib/work/resultDraft';
import { post, Results, RunBlock } from '../jobs/JobPrimitives';
import type { JobRunView, JobView } from '@/lib/jobs/jobs';

/** Keep text editing and its approval together, with source evidence retained. */
export default function ResultReview({ job, run, onChange, onEvidence }: { job: JobView; run: JobRunView; onChange: (job: JobView) => void; onEvidence: (run: JobRunView) => void }) {
    const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const [fields, setFields] = useState<{ record: number; field: string; label: string; value: string; original: string; type: string }[]>([]);
    const [selected, setSelected] = useState(0), [preview, setPreview] = useState(false);
    const revision = useRef(run.editorRevision ?? 0);
    const input = useRef<HTMLTextAreaElement>(null);
    const editable = job.canManage && run.status === 'needs_review' && canEditResult(job.design);
    const start = () => {
        revision.current = run.editorRevision ?? 0;
        setFields((run.output?.records ?? []).flatMap((r, i) => (job.design?.fields ?? []).filter(f => ['text', 'long_text', 'url'].includes(f.type) && (typeof r.values[f.key] === 'string' || r.values[f.key] == null)).map(f => ({ record: i, field: f.key, label: `${(run.output?.records.length ?? 0) > 1 ? `Result ${i + 1} · ` : ''}${f.label}`, type: f.type, value: String(r.values[f.key] ?? ''), original: String(r.values[f.key] ?? '') }))));
        setSelected(0); setPreview(false); setEditing(true); setError('');
    };
    const save = async () => {
        const changes = fields.filter(f => f.value !== f.original).map(({ record, field, value }) => ({ record, field, value }));
        if (!changes.length) { setEditing(false); return; }
        setBusy(true); setError('');
        try { const res = await post(job.id, { action: 'edit_result', runId: run.id, revision: revision.current, changes }); if (res.error || !res.job) throw Error(res.error ?? 'Could not save edits.'); onChange(res.job); setEditing(false); }
        catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    };
    const insert = (before: string, after = '') => {
        const field = fields[selected]; if (!field || !input.current) return;
        const { selectionStart: start, selectionEnd: end } = input.current;
        const value = field.value.slice(0, start) + before + field.value.slice(start, end) + after + field.value.slice(end);
        setFields(old => old.map((f, i) => i === selected ? { ...f, value } : f)); input.current.focus();
    };
    const field = fields[selected];
    return <div className="space-y-4">
        {error && <ErrorMessage className="text-red-400">{error}</ErrorMessage>}
        {editing ? <section className="result-editor space-y-3" aria-label="Edit draft result">
            <div className="flex flex-wrap items-center gap-3"><label className="min-w-0 flex-1 text-sm">Draft field<select className="ui-control mt-1 w-full" value={selected} onChange={e => setSelected(Number(e.target.value))}>{fields.map((f, i) => <option key={`${f.record}:${f.field}`} value={i}>{f.label}</option>)}</select></label><button className="ui-button" type="button" aria-pressed={preview} onClick={() => setPreview(p => !p)}>{preview ? 'Edit text' : 'Preview formatting'}</button></div>
            {field ? preview ? <div className="rounded-lg border border-border p-4"><IdeChatMarkdown text={field.value} /></div> : <><div className="result-formatting" aria-label="Draft formatting"><button className="ui-button" type="button" onClick={() => insert('## ')}>Heading</button><button className="ui-button" type="button" onClick={() => insert('**', '**')}>Bold</button><button className="ui-button" type="button" onClick={() => insert('- ')}>List</button><button className="ui-button" type="button" onClick={() => insert('[', '](https://)')}>Link</button></div><textarea ref={input} aria-label={field.label} className="ui-control min-h-64 w-full text-base leading-relaxed" maxLength={30000} value={field.value} onChange={e => setFields(old => old.map((f,i) => i === selected ? { ...f, value: e.target.value } : f))} /></> : <p>No editable text fields in this result. Use the dedicated deliverable editor.</p>}
            <p className="text-xs text-text-secondary">Sources and the original result are retained. Saving a revision requires a fresh human review; it does not publish anything.</p>
            {revision.current !== (run.editorRevision ?? 0) && <ErrorMessage className="text-amber-300">Another editor saved a newer version. Your text is preserved here, but saving this version will be blocked until you refresh and compare.</ErrorMessage>}
            <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 border-t border-border bg-background py-3"><button type="button" disabled={busy || !field} className="ui-button-primary" onClick={() => void save()}>{busy ? 'Saving…' : 'Save draft revision'}</button><button type="button" disabled={busy} className="ui-button" onClick={async () => { if (!fields.some(f => f.value !== f.original) || await askConfirm('Discard your unsaved draft changes?', { confirm: 'Discard changes', cancel: 'Keep editing', danger: true })) setEditing(false); }}>Cancel editing</button></div>
        </section> : <>
            <RunBlock job={job} run={run} onChange={onChange} onView={onEvidence} inlineResult />
            {run.output && !(run.status === 'failed' && job.design?.skill === 'link_building') && <Results job={job} run={run} view="content" />}
            {editable && <button className="ui-button" type="button" onClick={start}>Edit draft</button>}
        </>}
    </div>;
}
