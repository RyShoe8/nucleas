'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useRef, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import CompanyEvidence from './CompanyEvidence';
import type { TeamBoardView } from '@/lib/companies/teamBoard';
import type { libraryAsset } from '@/lib/assets/library';
import { editorForAsset } from '@/lib/creative/editors';
import { CREATIVE_TOOLS } from '@/lib/creative/tools';

type Library = { assets: ReturnType<typeof libraryAsset>[]; board: TeamBoardView; canManage?: boolean };
const safeLink = (url?: string) => url && /^https?:\/\//i.test(url) ? url : undefined;
export default function LibraryRecords({ companyId }: { companyId: string }) {
    const [data, setData] = useState<Library | null>(null), [error, setError] = useState('');
    const [revision, refresh] = useState(0), [busy, setBusy] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const wm = useWindowManager();
    useEffect(() => {
        const c = new AbortController();
        void fetch(`/api/os/companies/${companyId}/library`, { signal: c.signal, cache: 'no-store' })
            .then(async r => { const b = await r.json(); if (!r.ok) throw Error(b.error ?? 'Could not load company files and research.'); return b; })
            .then(b => { if (!c.signal.aborted) { setData(b); setError(''); } })
            .catch(e => { if (!c.signal.aborted) setError(e.message); });
        return () => c.abort();
    }, [companyId, revision]);
    const upload = async (file?: File) => {
        if (!file) return;
        if (file.size > 3_000_000) { setError('Use a file under 3 MB.'); return; }
        setBusy(true); setError('');
        try {
            const form = new FormData(); form.set('file', file); form.set('name', file.name); form.set('type', 'file'); form.set('linkedClientId', companyId);
            const response = await fetch('/api/assets/upload', { method: 'POST', body: form });
            const body = await response.json();
            if (!response.ok) throw Error(body.error ?? 'Upload failed.');
            refresh(n => n + 1);
        } catch (err) { setError(err instanceof Error ? err.message : 'Upload failed.'); }
        finally { setBusy(false); }
    };
    return <div className="company-library-records space-y-6">
        {error && <div  className="space-y-2 text-sm text-red-400"><ErrorMessage>{error}</ErrorMessage><button className="ui-button" onClick={() => refresh(n => n + 1)}>Reload files & research</button></div>}
        {!data ? !error && <p>Loading files & research…</p> : <>
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Files · {data.assets.length}</h3>{data.canManage && <>
                    <input ref={input} type="file" aria-label="Upload company file" className="hidden" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain" onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
                    <button className="ui-button" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Upload file'}</button>
                </>}</div>
                <p className="text-xs text-text-secondary">Company files and linked project assets. Images, PDF or text, up to 3 MB per upload.</p>
                {data.assets.map(a => {
                    const editor = editorForAsset(a, companyId);
                    return <article key={a.id} className="space-y-2 rounded-xl border border-border p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2"><strong className="min-w-0 break-words">{a.name}</strong><span className="text-xs text-text-secondary">{a.type}</span></div>
                        {a.description && <p className="break-words text-sm text-text-secondary">{a.description}</p>}
                        <div className="flex flex-wrap gap-2">
                            {editor && <button className="ui-button" onClick={() => wm.open(editor.moduleId, { payload: editor.payload })}>Edit in {CREATIVE_TOOLS.find(tool=>tool.moduleId===editor.moduleId)?.title??'Studio'}</button>}
                            {a.hasFile && <a className="ui-button" href={`/api/assets/${a.id}/content?download=1`} download>Download</a>}
                            {safeLink(a.url) && <a className="ui-button" href={safeLink(a.url)} target="_blank" rel="noreferrer">Open source ↗</a>}
                        </div>
                        {a.text && <details><summary className="cursor-pointer text-sm">Read content</summary><p className="mt-2 whitespace-pre-wrap break-words text-sm">{a.text}</p>{a.textTruncated && <p className="text-xs text-text-secondary">Preview shortened. Download for the complete text.</p>}</details>}
                        {!editor && !a.hasFile && !safeLink(a.url) && !a.text && <p className="text-xs text-text-secondary">This record has no file or source attached.</p>}
                    </article>;
                })}
                {!data.assets.length && <p className="rounded-xl border border-dashed border-border p-4 text-sm text-text-secondary">No files saved yet. Upload a reference here or attach it when giving the team work.</p>}
                {data.assets.length >= 100 && <p className="text-xs text-text-secondary">Showing the 100 most recently updated files.</p>}
            </section>
            <section className="space-y-3"><h3 className="font-semibold">Research & sources</h3>
                <CompanyEvidence key={companyId} companyId={companyId} board={data.board} canManage={Boolean(data.canManage)} onChange={board => setData(current => current ? { ...current, board } : current)} />
                {!!data.board.plan.length && <details><summary className="cursor-pointer text-sm">Working notes · {data.board.plan.length}</summary><ul className="mt-2 space-y-2 text-sm">{data.board.plan.map((p, i) => <li key={i}>{p.point}</li>)}</ul></details>}
            </section>
        </>}
    </div>;
}
