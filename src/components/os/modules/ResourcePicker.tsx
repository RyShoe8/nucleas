'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { useEffect, useState } from 'react';

interface Candidate {
    externalId: string;
    label: string;
    detail?: string;
    pinnedTo?: { companyId: string; name: string };
}
interface Account {
    secretId: string;
    accountHint: string;
    candidates: Candidate[];
    error?: string;
}
interface Options {
    noun: string;
    pinned?: { externalId: string; label?: string };
    accounts: Account[];
    selected?: { externalId: string; label?: string }[];
    secretId?: string;
}

/** Lists what the connected account(s) can see and pins the chosen resource to the company. */
export default function ResourcePicker({
    companyId,
    provider,
    onPinned,
    onClose,
}: {
    companyId: string;
    provider: string;
    onPinned: () => void;
    onClose: () => void;
}) {
    const [options, setOptions] = useState<Options | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState('');
    const [saving, setSaving] = useState(false);
    const [selected, setSelected] = useState<string[]>([]);
    const [accountId, setAccountId] = useState('');
    const multiple = provider === 'ga4';

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const res = await fetch(`/api/os/companies/${companyId}/resources/${provider}`);
            const data = (await res.json().catch(() => ({}))) as Options & { error?: string };
            if (cancelled) return;
            if (!res.ok) setError(data.error ?? `Failed (${res.status})`);
            else { setOptions(data); setSelected((data.selected ?? (data.pinned ? [data.pinned] : [])).map(p=>p.externalId)); setAccountId(data.secretId ?? data.accounts[0]?.secretId ?? ''); }
        })().catch(() => { if (!cancelled) setError('Could not load connected properties. Close and try again.'); });
        return () => {
            cancelled = true;
        };
    }, [companyId, provider]);

    const pin = async (account: Account, candidate: Candidate) => {
        if (candidate.pinnedTo && !await askConfirm(`${candidate.label} is pinned to ${candidate.pinnedTo.name}. Move it to this company?`, { confirm: 'Move it here' })) return;
        setSaving(true);
        setError(null);
        try {
        const res = await fetch(`/api/os/companies/${companyId}/resources/${provider}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ secretId: account.secretId, externalId: candidate.externalId, move: Boolean(candidate.pinnedTo) }),
        });
        setSaving(false);
        if (!res.ok) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            setError(data.error ?? `Failed (${res.status})`);
            return;
        }
        onPinned();
        } catch { setError('Could not save this connection. Try again.'); }
        finally { setSaving(false); }
    };

    const saveProperties = async () => {
        setSaving(true); setError(null);
        try {
            const res = await fetch(`/api/os/companies/${companyId}/resources/${provider}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secretId: accountId, externalIds: selected }) });
            const data = await res.json().catch(()=>({}));
            if (!res.ok) throw new Error(data.error ?? 'Could not save properties.');
            onPinned();
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not save properties.'); }
        finally { setSaving(false); }
    };

    const q = filter.trim().toLowerCase();
    const matches = (c: Candidate) => !q || c.label.toLowerCase().includes(q) || (c.detail ?? '').toLowerCase().includes(q);

    return (
        <div className="resource-picker mt-3 rounded-xl border border-border p-4 bg-background-elevated">
            {multiple && <div className="mb-4 space-y-3"><h3 className="font-semibold">Analytics properties</h3><p className="text-sm text-text-secondary">Select all the properties for this company from one Google account. Avoid properties that track the same traffic twice.</p><label className="block text-sm">Google account<select className="ui-control mt-1 w-full" disabled={saving} value={accountId} onChange={e=>{ setAccountId(e.target.value); setSelected([]); }}>{options?.accounts.map(a=><option key={a.secretId} value={a.secretId}>{a.accountHint}</option>)}</select></label></div>}
            <div className="flex items-center gap-2 mb-2">
                <input
                    aria-label="Search connected resources"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder={options ? `Search ${options.noun.toLowerCase()}s` : 'Loading…'}
                    className="flex-1 min-w-0 h-7 px-2 rounded border border-border bg-background text-xs"
                    autoFocus
                />
                <button type="button" onClick={onClose} className="text-[11px] text-text-secondary hover:text-text-primary">
                    Close
                </button>
            </div>
            {error ? <ErrorMessage className="text-[11px] text-red-400 mb-1">{error}</ErrorMessage> : null}
            {options === null && !error ? <p className="text-[11px] text-text-secondary">Loading what the account can see…</p> : null}
            {options?.accounts.length === 0 ? <p className="text-[11px] text-text-secondary">No connected account for this integration yet.</p> : null}
            <div className="max-h-56 overflow-y-auto space-y-2">
                {options?.accounts.filter(a=>!multiple || a.secretId===accountId).map((account) => (
                    <div key={account.secretId}>
                        <p className="text-[10px] uppercase tracking-wider text-text-secondary mb-1">{account.accountHint}</p>
                        {account.error ? <p className="text-[11px] text-amber-400">{account.error}</p> : null}
                        <ul>
                            {account.candidates.filter(matches).map((c) => {
                                const current = options.pinned?.externalId === c.externalId;
                                return (
                                    <li key={c.externalId}>
                                        {multiple ? <label className="flex items-start gap-3 p-3 rounded-lg hover:bg-background-card"><input type="checkbox" className="mt-1" checked={selected.includes(c.externalId)} disabled={saving || Boolean(c.pinnedTo)} onChange={e=>setSelected(ids=>e.target.checked ? [...ids,c.externalId] : ids.filter(id=>id!==c.externalId))}/><span className="min-w-0"><strong className="block text-sm font-medium">{c.label}</strong><small className="text-text-secondary">{c.detail}{c.pinnedTo ? ` · Assigned to ${c.pinnedTo.name}` : ''}</small></span></label> :
                                        <button
                                            type="button"
                                            disabled={saving || current}
                                            onClick={() => pin(account, c)}
                                            className="w-full text-left px-2 py-1 rounded hover:bg-background-card disabled:opacity-60 flex items-baseline gap-2"
                                        >
                                            <span className="text-xs truncate">{c.label}</span>
                                            {c.detail ? <span className="text-[10px] text-text-secondary truncate">{c.detail}</span> : null}
                                            <span className="ml-auto text-[10px] flex-shrink-0 text-text-secondary">
                                                {current ? 'current' : c.pinnedTo ? `on ${c.pinnedTo.name}` : ''}
                                            </span>
                                        </button>}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
            </div>
            {multiple && <footer className="editor-actions"><button type="button" className="ui-button-primary" disabled={saving || !selected.length || !accountId} onClick={()=>void saveProperties()}>{saving ? 'Saving…' : `Save ${selected.length} ${selected.length===1?'property':'properties'}`}</button><p className="text-xs text-text-secondary">Saving refreshes historical data. Visitor counts are summed, not deduplicated across properties.</p></footer>}
        </div>
    );
}
