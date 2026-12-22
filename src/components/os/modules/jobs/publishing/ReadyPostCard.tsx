'use client';
import { useUndo } from '@/hooks/os/useUndo';
import {actionReceipt} from '@/lib/voice/actionReceipt';
import { enabled,editDraft,useSurfaceAction } from '@/lib/voice/desktopActions';
import {useWindowManager} from '@/hooks/os/useWindowManager';
import TalkItThrough from '../TalkItThrough';
import PlainFailure from '../PlainFailure';

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PostConfirmed } from './confirmedPosts';
import { slugifyTitle } from '@/lib/blog/slugify';
import { PLATFORM_RULES, manualPostText } from '@/lib/publishing/compose';
import { PLATFORM_LABEL, MANUAL_ONLY } from '@/lib/publishing/config';
import type { DeliveryView } from '@/lib/publishing/engine';
import type { JobView } from '../JobPrimitives';
import { postJobAction as act, confirmPosted, readDelivery, savePostCopy } from '../jobApi';


/** Where a person goes to post this by hand, prefilled where the platform allows it. */
function openUrl(delivery: DeliveryView, subreddit: string | null): string | null {
    if (delivery.platform === 'reddit') {
        if (!subreddit) return null;
        const url = new URL(`https://www.reddit.com/r/${subreddit}/submit`);
        url.searchParams.set('type', delivery.videoDownload?'VIDEO':'TEXT');
        if (delivery.title) url.searchParams.set('title', delivery.title);
        if (delivery.body.length < 6000) url.searchParams.set('text', delivery.body);
        return url.toString();
    }
    if (delivery.platform === 'bluesky') return `https://bsky.app/intent/compose?text=${encodeURIComponent(manualPostText(delivery.platform, delivery.body, delivery.link))}`;
    return 'https://www.facebook.com/';
}

/**
 * One post waiting for a person: the copy to paste, the images to upload, a button that opens the
 * platform, and "Mark as posted" so the rest of the team sees it is done.
 */
export default function ReadyPostCard({ jobId, companyName, delivery, subreddit, formUrl = null, onChange }: { jobId: string; companyName?: string; delivery: DeliveryView; subreddit: string | null; formUrl?: string | null; onChange: (job: JobView) => void }) {
    const wm = useWindowManager();
    const confirmInPanel = useContext(PostConfirmed);
    const [saved, setSaved] = useState(false);
    const [pending, setBusy] = useState<string | null>(null);
    // A rewrite runs on the server after the request ends, so the saved draft says when it is over.
    const rewriting = delivery.rewriting === true;
    const busy = pending ?? (rewriting ? 'rebuild' : null);
    const [actionError, setError] = useState<string | null>(null);
    const error = actionError ?? delivery.rewriteError ?? null;
    const [copied, setCopied] = useState<string | null>(null);
    const refresh = useRef(onChange);
    useEffect(() => { refresh.current = onChange; }, [onChange]);
    useEffect(() => {
        if (!rewriting) return;
        let live = true;
        let timer = 0;
        const check = async () => {
            const job = await readDelivery(jobId, delivery.id);
            if (!live) return;
            const publishing = job?.publishing;
            const now = [...(publishing?.ready ?? []), ...(publishing?.recent ?? [])].find(d => d.id === delivery.id);
            if (job && !now?.rewriting) {
                refresh.current(job);
                window.dispatchEvent(new Event('nucleas:jobs-changed'));
            } else timer = window.setTimeout(check, 6000);
        };
        timer = window.setTimeout(check, 6000);
        return () => { live = false; window.clearTimeout(timer); };
    }, [rewriting, jobId, delivery.id]);
    const [editing, setEditing] = useState(false);
    const editor = useRef<HTMLTextAreaElement>(null);
    const editButton = useRef<HTMLButtonElement>(null);
    const restoreFocus = useRef(false);
    const [editSaved, setEditSaved] = useState(false);
    useLayoutEffect(() => {
        if (editing && editor.current) {
            restoreFocus.current = true;
            editor.current.focus({ preventScroll: true });
            editor.current.closest('article')?.scrollIntoView({ block: 'nearest' });
        } else if (!editing && restoreFocus.current) {
            restoreFocus.current = false;
            editButton.current?.focus();
        }
    }, [editing]);
    const [title, setTitle] = useState(delivery.title ?? '');
    const [body, setBody] = useState(delivery.body);
    const [marking, setMarking] = useState(false);
    const [postedUrl, setPostedUrl] = useState('');
    const [fieldValues, setFieldValues] = useState<Record<string, string | boolean>>({});

    const run = async (label: string, payload: Record<string, unknown>) => {
        const report=actionReceipt();
        setBusy(label);
        setError(null);
        const res = await (label === 'posted'
            ? confirmPosted(jobId, delivery.id, postedUrl, () => setBusy('checking'))
            : label === 'edit' && delivery.platform !== 'admin'
            ? savePostCopy(jobId, delivery.id, body, delivery.platform === 'reddit' ? title : undefined)
            : act(jobId, { deliveryId: delivery.id, ...payload })
        ).catch(() => ({ error: 'Could not confirm the change. Check the saved post before retrying.', job: undefined }));
        setBusy(null);
        report(res.error||(!res.job&&label!=='posted')?{success:false,message:res.error||'Check the saved post.'}:
            {success:true,message:label==='posted'?'Marked as posted.':label==='edit'?'Changes saved.':label==='rebuild'?'Rewriting the draft. This takes a few minutes.':'Request processed. Check the delivery status.'});
        if (res.error || (!res.job && label !== 'posted')) return setError(res.error ?? 'Failed');
        setEditing(false);
        setMarking(false);
        if (label === 'edit') setEditSaved(true);
        if (label === 'posted') {
            setSaved(true);
            confirmInPanel?.(res.job?.publishing?.recent.find(d => d.id === delivery.id && d.status === 'posted')
                ?? { ...delivery, status: 'posted', postedUrl: null, error: null, following: undefined });
        }
        if (res.job) onChange(res.job);
        else void readDelivery(jobId, delivery.id).then(job => { if (job) onChange(job); });
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
    };
    const copy = async (label: string, value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            setCopied(label);
            window.setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500);
        } catch {
            setCopied('failed');
        }
    };

    const undo = useUndo();
    const isReddit = delivery.platform === 'reddit';
    const open = openUrl(delivery, subreddit);
    const canPostNow = !MANUAL_ONLY.includes(delivery.platform) && delivery.status === 'ready';
    const images = delivery.assets.filter((a) => a.kind === 'image');
    const video = delivery.assets.find((a) => a.kind === 'video');
    const fullText = isReddit ? delivery.body : manualPostText(delivery.platform, delivery.body, delivery.link);
    const limit = delivery.platform === 'admin' ? 0 : PLATFORM_RULES[delivery.platform].maxChars;
    const length = Array.from(delivery.platform === 'bluesky' ? manualPostText('bluesky', body, delivery.link) : body).length;
    const over = limit > 0 && length > limit;
    const startEdit = () => {
        if (busy || marking) return;
        setTitle(delivery.title ?? '');
        revisions.current=[];setBody(delivery.body);
        setError(null);
        setEditSaved(false);
        setEditing(true);
    };
    const cancelEdit = () => { if (!busy) { setEditing(false); setError(null); } };
    const saveEdit = () => run('edit', {});

    const rephrase=/^(?:(?:make|rewrite|shorten|expand|rephrase) (?:it|this|that|the (?:post|draft|copy))|make (?:it )?more )/i;
    const revisions=useRef<string[]>([]);
    const draftAction=useSurfaceAction({
        id:'post:'+delivery.id,
        match:t=>enabled('editing') && (rephrase.test(t)||/^(?:(?:show(?: me)?|restore|use) (?:the )?original|undo|replace |(?:remove|delete|cut) .+paragraph)/i.test(t)),
        async execute(t,valid){
            let next=editDraft(t,body,delivery.body,revisions.current.at(-1));
            if(rephrase.test(t)){
                const field=editor.current;
                const reply=await fetch('/api/os/voice/command',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(45000),body:JSON.stringify({action:'edit_post',jobId,instruction:t,draft:body})}).then(r=>r.ok?r.json():null).catch(()=>null);
                if(!reply?.draft||!valid()||!field||field!==editor.current||field.disabled||field.value!==body)return {message:'Could not apply the revision safely. Your draft is unchanged.',failed:true};
                next=reply.draft as string;
            }
            if(next===undefined)return {failed:true,message:'No unique edit found. Select the exact text or specify a paragraph.'};
            if(/^undo/i.test(t))revisions.current.pop();
            else revisions.current=[...revisions.current.slice(-19),body];
            setBody(next);
            return {message:'Draft changed. Review before saving.',verified:()=>editor.current?.value===next};
        }
    },editing&&!busy);
    if (saved || delivery.status === 'posted') return null;
    if (busy === 'checking') return <p role="status" className="ui-card p-3 text-sm">Checking whether the post was saved…</p>;
    if (delivery.status === 'publishing') {
        return <div className="ui-card p-3 text-xs text-sky-400">{delivery.platform === 'admin' ? `Adding “${delivery.itemTitle}” to the admin…` : `Posting “${delivery.itemTitle}” to ${PLATFORM_LABEL[delivery.platform]}…`}</div>;
    }

    // An admin record: the values to enter, each copyable, and the form as Nucleas filled it.
    if (undo.pending) return <article data-delivery-id={delivery.id}>{undo.bar}</article>;
    if (delivery.platform === 'admin') {
        return (
            <article data-delivery-id={delivery.id} className="ui-card space-y-2 p-3 text-sm">
                <header className="flex items-center gap-2">
                    <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Admin</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-text-secondary">{companyName ? `${companyName} · ` : ''}{delivery.itemTitle}</span>
                </header>
                {(delivery.error || error || delivery.status === 'failed') && <TalkItThrough jobId={jobId} deliveryId={delivery.id} error={error || delivery.error || undefined} />}
                {delivery.error ? <PlainFailure jobId={jobId} deliveryId={delivery.id} raw={delivery.error} /> : null}
                {delivery.heldFor === 'reddit' ? (
                    <p className="rounded border border-border p-2 text-xs text-text-secondary">
                        Waiting for the Reddit post. When you post it, this takes on your Reddit edits{delivery.status === 'ready' ? ' and goes out' : ''}. If the Reddit card is not handled{delivery.holdUntil ? ` by ${new Date(delivery.holdUntil).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ' within a day'}, it goes out as written.
                    </p>
                ) : null}
                {delivery.researched?.length ? (
                    <details className="text-xs text-text-secondary">
                        <summary className="cursor-pointer">Facts from other sites · {delivery.researched.length}</summary>
                        <ul className="mt-1 space-y-1">
                            {delivery.researched.map((row) => (
                                <li key={`${row.url}-${row.fact}`} className="break-words">
                                    {row.fact} <a href={row.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{row.site}</a>
                                </li>
                            ))}
                        </ul>
                    </details>
                ) : null}
                {editing ? <form className="space-y-3" onSubmit={event => { event.preventDefault(); void run('edit', { action: 'edit_post', values: fieldValues }); }}>
                    <p className="text-xs text-text-secondary">Save your changes before opening the form or adding the deal. Saved values are shared with the team and used when Nucleas adds it.</p>
                    {delivery.fields?.filter(field => /\bcasino\b/i.test(field.label)).map(field => <p key={field.label} className="text-xs text-text-secondary">{field.label}: {field.value}</p>)}
                    {delivery.fields?.some(field => /^slug$/i.test(field.label.trim())) ? <p className="text-xs text-text-secondary">Slug (automatic): {slugifyTitle(String(fieldValues[(delivery.editableFields ?? []).find(field => /^(title|name)$/i.test(field.label.trim()) || /^(title|name)$/i.test(field.key))?.key ?? 'title'] ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, ''))}</p> : null}
                    {(delivery.editableFields ?? []).map(field => <label key={field.key} className="block space-y-1">
                        <span className="text-xs text-text-secondary">{field.label}{field.required ? ' *' : ''}</span>
                        {field.type === 'checkbox' ? <input type="checkbox" checked={fieldValues[field.key] === true} onChange={event => setFieldValues({ ...fieldValues, [field.key]: event.target.checked })} />
                            : field.options?.length ? <select className="ui-control w-full" required={field.required} value={String(fieldValues[field.key] ?? '')} onChange={event => setFieldValues({ ...fieldValues, [field.key]: event.target.value })}><option value="">Select…</option>{!field.options.some(option => option.value === String(fieldValues[field.key] ?? '')) && fieldValues[field.key] ? <option value={String(fieldValues[field.key])}>{String(fieldValues[field.key])}</option> : null}{field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
                                : ['textarea', 'richtext'].includes(field.type) ? <textarea className="ui-control min-h-28 w-full" required={field.required} value={String(fieldValues[field.key] ?? '')} onChange={event => setFieldValues({ ...fieldValues, [field.key]: event.target.value })} />
                                    : <input className="ui-control w-full" type={['number', 'date', 'datetime-local', 'time', 'url', 'email', 'tel'].includes(field.type) ? field.type : 'text'} step={field.type === 'number' ? 'any' : undefined} required={field.required} value={String(fieldValues[field.key] ?? '')} onChange={event => setFieldValues({ ...fieldValues, [field.key]: event.target.value })} />}
                    </label>)}
                    <div className="flex gap-2"><button type="submit" className="ui-button-primary" disabled={busy !== null}>{busy === 'edit' ? 'Saving…' : 'Save changes'}</button><button type="button" className="ui-button" disabled={busy !== null} onClick={() => setEditing(false)}>Cancel</button></div>
                </form> : !delivery.fields?.length ? (
                    // No form values: show what the deal is, and offer to fill them again or by hand.
                    <div className="space-y-2">
                        {!delivery.error ? <p className="rounded border border-amber-400/40 bg-amber-400/5 p-2 text-xs text-amber-300">Nucleas has not filled in the form values for this deal yet.</p> : null}
                        {delivery.body ? <p className="whitespace-pre-wrap break-words rounded bg-background-elevated/50 p-2 text-xs leading-relaxed">{delivery.body}</p> : null}
                        {delivery.link ? <a href={delivery.link} target="_blank" rel="noreferrer" className="block break-all text-xs text-primary underline">{delivery.link}</a> : null}
                        <button type="button" className="ui-button-primary" disabled={busy !== null} onClick={() => void run('refill', { action: 'refill_post' })}>{busy === 'refill' ? 'Filling it in…' : 'Fill it in again'}</button>
                    </div>
                ) : <dl className="divide-y divide-border rounded border border-border">
                    {(delivery.fields ?? []).map((f) => (
                        <div key={f.label} className="flex items-start gap-3 px-2 py-1.5">
                            <dt className="w-32 shrink-0 text-xs text-text-secondary">{f.label}</dt>
                            <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words">{f.value}</dd>
                            <button type="button" className="shrink-0 text-[11px] text-text-secondary hover:text-text-primary" onClick={() => void copy(f.label, f.value)}>{copied === f.label ? 'Copied' : 'Copy'}</button>
                        </div>
                    ))}
                </dl>}
                {delivery.screenshot && !editing ? (
                    <details className="text-xs">
                        <summary className="cursor-pointer text-text-secondary">How Nucleas filled the form</summary>
                        {/* eslint-disable-next-line @next/next/no-img-element -- a screenshot taken by the browser worker */}
                        <img src={`data:image/jpeg;base64,${delivery.screenshot}`} alt="The admin form as Nucleas filled it" className="mt-2 max-h-[480px] w-full rounded border border-border object-contain object-top" />
                    </details>
                ) : null}
                {!editing && (marking ? (
                    <div className="flex flex-wrap items-center gap-2">
                        <input className="ui-control min-w-0 flex-1" value={postedUrl} onChange={(e) => setPostedUrl(e.target.value)} placeholder="Link to the record (optional)" aria-label="Link to the record" />
                        <button type="button" className="ui-button-primary" disabled={busy !== null} onClick={() => void run('posted', { action: 'mark_posted', postedUrl })}>{busy === 'posted' ? 'Saving…' : 'Done'}</button>
                        <button type="button" className="ui-button" onClick={() => setMarking(false)}>Cancel</button>
                    </div>
                ) : (
                    <div className="flex flex-wrap gap-1.5">
                        {formUrl ? <a href={formUrl} target="_blank" rel="noreferrer" className="ui-button">Open the form ↗</a> : null}
                        <button type="button" className="ui-button" disabled={busy !== null || delivery.status !== 'ready'} onClick={() => void run('now', { action: 'post_now' })}>{busy === 'now' ? 'Adding…' : 'Add it for me'}</button>
                        <button type="button" className="ui-button-primary" onClick={() => setMarking(true)}>Mark as added</button>
                        {delivery.editableFields?.length ? <button type="button" className="ui-button" disabled={busy !== null} onClick={() => { setFieldValues(Object.fromEntries(delivery.editableFields!.map(field => [field.key, field.value]))); setEditing(true); }}>Edit deal</button> : null}
                        <span className="flex-1" />
                        <button type="button" className="min-h-[36px] px-2 text-[11px] text-text-secondary hover:text-text-primary sm:min-h-0 sm:px-0" disabled={busy !== null} onClick={() => undo.start('Skipped. Nobody will be asked to add it.', () => void run('skip', { action: 'skip_post' }))}>Skip</button>
                    </div>
                ))}
                {copied === 'failed' ? <p className="text-[11px] text-red-400">Could not copy. Select the text and copy it by hand.</p> : null}
                {error && error !== delivery.error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
            </article>
        );
    }


    // Keep the editor inside the active work surface. A native modal makes the
    // entire document inert, including other retained work panels.
    if (editing) return (
        <article ref={draftAction} data-delivery-id={delivery.id} className="ui-card space-y-3 p-3 text-sm"
            aria-label={`Edit ${PLATFORM_LABEL[delivery.platform]} post`}
            onKeyDown={e => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelEdit();
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    if (!busy && body.trim()) void saveEdit();
                }
            }}>
            <h3 className="truncate font-semibold">Edit {PLATFORM_LABEL[delivery.platform]} post · {delivery.itemTitle}</h3>
            {isReddit ? <input className="ui-control w-full font-semibold" disabled={busy !== null} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} aria-label="Title" /> : null}
            <textarea data-voice-post ref={editor} rows={12} className="ui-control w-full min-h-32 max-h-[48dvh] resize-y leading-relaxed" disabled={busy !== null} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Post" />
            {error && <p role="alert" className="max-h-20 overflow-auto text-xs text-red-400">{error}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="ui-button-primary" disabled={busy !== null || !body.trim()} onClick={() => void saveEdit()}>{busy === 'edit' ? 'Saving…' : 'Save'}</button>
                <button type="button" className="ui-button" disabled={busy !== null} onClick={cancelEdit}>Cancel</button>
                <span className="flex-1" />
                {limit ? <span className={`text-[11px] tabular-nums ${over ? 'text-red-400' : 'text-text-secondary'}`} aria-live="polite">{length} / {limit}{over ? ' · too long for this platform' : ''}</span> : null}
            </div>
        </article>
    );

    return (
        <article data-delivery-id={delivery.id} className="ui-card space-y-2 p-3 text-sm">
            <header className="flex items-center gap-2">
                <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">{PLATFORM_LABEL[delivery.platform]}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-text-secondary">{companyName ? `${companyName} · ` : ''}{delivery.itemTitle}{isReddit && subreddit ? ` · r/${subreddit}` : ''}</span>
                {editSaved && <span role="status" className="text-xs text-primary">Changes saved</span>}
                <button type="button" className="ui-button" disabled={busy !== null || marking} ref={editButton} onClick={startEdit}>Edit</button>
            </header>
            {(delivery.error || error || delivery.status === 'failed') && <TalkItThrough jobId={jobId} deliveryId={delivery.id} error={error || delivery.error || undefined} />}
            {error ? <p role="alert" className="text-sm text-red-400">{error}</p>
                : delivery.error && busy !== 'rebuild' ? <PlainFailure jobId={jobId} deliveryId={delivery.id} raw={delivery.error} /> : null}

                <div
                    className={`space-y-1 rounded ${marking ? '' : 'cursor-text hover:bg-background-elevated/50'}`}
                    title={marking ? undefined : 'Click to edit'}
                    onClick={(e) => { if (!(e.target instanceof HTMLAnchorElement) && !window.getSelection()?.toString()) startEdit(); }}
                >
                    {delivery.title ? <p className="font-semibold leading-snug">{delivery.title}</p> : null}
                    <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed">{delivery.body}</p>
                    {delivery.link && !isReddit ? <a href={delivery.link} target="_blank" rel="noreferrer" className="block truncate text-xs text-primary underline">{delivery.link}</a> : null}
                </div>

            {delivery.promoProject && delivery.status === 'ready' && <button type="button" className="ui-button" disabled={busy !== null || marking}
                onClick={() => void run('rebuild', { action: 'rebuild_launch' })}>
                {busy === 'rebuild' ? 'Writing and checking…' : 'Rewrite & check draft'}
            </button>}
            {busy === 'rebuild' && <p role="status" className="text-xs text-text-secondary">This takes a few minutes. You can leave this page; the new draft will be here when it is ready.</p>}
            {delivery.promoProject && <button type="button" className="ui-button" onClick={()=>wm.open('video',{payload:{...delivery.promoProject!}})}>Open launch video</button>}
            {delivery.videoDownload&&<div className="space-y-2 text-xs"><a className="ui-button" href={delivery.videoDownload} target="_blank" rel="noreferrer">Download approved video</a><p>Upload this video with the reviewed copy below. Mark it posted after the platform confirms it.</p></div>}{images.length || video ? (
                <div className="flex flex-wrap items-end gap-2">
                    {images.map((image) => (
                        <a key={image.url} href={`/api/os/jobs/${jobId}/asset?url=${encodeURIComponent(image.url)}`} className="group block" title="Download image">
                            {/* eslint-disable-next-line @next/next/no-img-element -- remote images from the company's own pages */}
                            <img src={image.url} alt="" className="h-16 w-24 rounded border border-border object-cover group-hover:opacity-80" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                            <span className="block text-center text-[10px] text-text-secondary">Download image</span>
                        </a>
                    ))}
                    {video ? <a href={video.url} target="_blank" rel="noreferrer" className="ui-button text-xs">Video ↗</a> : null}
                </div>
            ) : null}

            {delivery.following?.length ? (
                <section className="space-y-2 rounded border border-border p-2">
                    <p className="text-xs text-text-secondary">
                        When you mark this posted, {delivery.following.map((f) => PLATFORM_LABEL[f.platform]).join(' and ')} take on your Reddit edits and go out. Edit one below to post it exactly as you write it instead.
                    </p>
                    {delivery.following.map((f) => <FollowingPost key={f.id} jobId={jobId} delivery={f} onChange={onChange} />)}
                </section>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
                <input className="ui-control min-w-0 flex-1 basis-48" type="url" disabled={busy !== null} value={postedUrl}
                    onChange={e=>setPostedUrl(e.target.value)} placeholder="Live post link (optional)" aria-label="Link to the live post" />
                {marking && delivery.following?.length ? <>
                    <p className="w-full text-sm" role="status">This will also publish to {delivery.following.map(f=>PLATFORM_LABEL[f.platform]).join(' and ')}.</p>
                    <button type="button" className="ui-button-primary" disabled={busy !== null} onClick={() => void run('posted', {action:'mark_posted', postedUrl})}>{busy === 'posted' ? 'Saving…' : 'Confirm and publish'}</button>
                    <button type="button" className="ui-button" disabled={busy !== null} onClick={() => setMarking(false)}>Cancel</button>
                </> : <button type="button" className="ui-button-primary" disabled={busy !== null}
                    onClick={() => delivery.following?.length ? setMarking(true) : void run('posted', {action:'mark_posted',postedUrl})}>
                    {busy === 'posted' ? 'Saving…' : delivery.following?.length ? 'Mark as posted…' : 'Mark as posted'}
                </button>}
            </div>
            {!marking ? (
                <div className="flex flex-wrap gap-1.5">
                    {isReddit && delivery.title ? <button type="button" className="ui-button" onClick={() => void copy('title', delivery.title!)}>{copied === 'title' ? 'Copied' : 'Copy title'}</button> : null}
                    <button type="button" className="ui-button" onClick={() => void copy('body', fullText)}>{copied === 'body' ? 'Copied' : isReddit ? 'Copy body' : 'Copy post'}</button>
                    {open ? <a href={open} target="_blank" rel="noreferrer" className="ui-button">{isReddit ? `Open r/${subreddit}` : `Open ${PLATFORM_LABEL[delivery.platform]}`} ↗</a> : null}
                    {canPostNow ? <button type="button" className="ui-button" disabled={busy !== null || delivery.status !== 'ready'} onClick={() => void run('now', { action: 'post_now' })}>{busy === 'now' ? 'Posting…' : 'Post it for me'}</button> : null}
                    <span className="flex-1" />
                    <button type="button" className="min-h-[36px] px-2 text-[11px] text-text-secondary hover:text-text-primary sm:min-h-0 sm:px-0" disabled={busy !== null} onClick={() => undo.start('Skipped. Nobody will be asked to post it.', () => void run('skip', { action: 'skip_post' }))}>Skip</button>
                </div>
            ) : null}
            {isReddit && !subreddit ? <p className="text-[11px] text-text-secondary">No subreddit is set for this company. Add it in the Company window.</p> : null}
            {copied === 'failed' ? <p className="text-[11px] text-red-400">Could not copy. Select the text and copy it by hand.</p> : null}
        </article>
    );
}

/** A Facebook or Bluesky post waiting for the Reddit card, edited on that card. Bluesky shows its character limit. */
function FollowingPost({ jobId, delivery, onChange }: { jobId: string; delivery: DeliveryView; onChange: (job: JobView) => void }) {
    const [editing, setEditing] = useState(false);
    const [body, setBody] = useState(delivery.body);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const limit = delivery.platform === 'admin' ? 0 : PLATFORM_RULES[delivery.platform].maxChars;
    const count = (text: string) => Array.from(delivery.platform === 'bluesky' ? manualPostText('bluesky', text, delivery.link) : text).length;
    const length = count(editing ? body : delivery.body);
    const over = limit > 0 && length > limit;
    const save = async () => {
        setBusy(true);
        setError(null);
        const res = await savePostCopy(jobId, delivery.id, body);
        setBusy(false);
        if (res.error || !res.job) return setError(res.error ?? 'Failed');
        setEditing(false);
        onChange(res.job);
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
    };
    return (
        <div className="space-y-1">
            <div className="flex items-center gap-2">
                <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">{PLATFORM_LABEL[delivery.platform]}</span>
                <span className="flex-1" />
                {limit && delivery.platform === 'bluesky' ? <span className={`text-[11px] tabular-nums ${over ? 'text-red-400' : 'text-text-secondary'}`} aria-live="polite">{length} / {limit}{over ? ' · too long' : ''}</span> : null}
                {!editing ? <button type="button" className="min-h-[36px] px-2 text-[11px] text-text-secondary hover:text-text-primary sm:min-h-0 sm:px-0" onClick={() => { setBody(delivery.body); setEditing(true); }}>Edit</button> : null}
            </div>
            {editing ? (
                <div className="space-y-1" onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy && !over) void save(); }}>
                    <textarea autoFocus className="ui-control h-28 w-full resize-y text-xs leading-relaxed" value={body} onChange={(e) => setBody(e.target.value)} aria-label={`${PLATFORM_LABEL[delivery.platform]} post`} />
                    <div className="flex gap-2">
                        <button type="button" className="ui-button-primary" disabled={busy || !body.trim() || over} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
                        <button type="button" className="ui-button" onClick={() => setEditing(false)}>Cancel</button>
                    </div>
                </div>
            ) : (
                <p className="max-h-32 cursor-text overflow-y-auto whitespace-pre-wrap break-words rounded text-xs leading-relaxed hover:bg-background-elevated/50" title="Click to edit" onClick={() => { setBody(delivery.body); setEditing(true); }}>{delivery.body}</p>
            )}
            {error ? <p role="alert" className="text-xs text-red-400">{error}</p> : null}
        </div>
    );
}
