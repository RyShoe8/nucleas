'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import SurfaceMenu from '../shell/SurfaceMenu';
import SurfaceIcon from '../shell/SurfaceIcon';

import { useCallback, useEffect, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import AddCompanyForm from './AddCompanyForm';
import { RELATIONSHIP_LABEL, type OsCompanySummary } from './companyTypes';
import WorkspaceNavigation from './workspace/WorkspaceNavigation';

export function useOsCompanies() {
    const [companies, setCompanies] = useState<OsCompanySummary[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    // Bumped when a company is added anywhere (this window or another), so every list refreshes.
    const [reload, setReload] = useState(0);

    useEffect(() => {
        const refresh = () => setReload((n) => n + 1);
        window.addEventListener('nucleas:companies-changed', refresh);
        return () => window.removeEventListener('nucleas:companies-changed', refresh);
    }, []);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch('/api/os/companies');
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = (await res.json()) as { companies: OsCompanySummary[] };
                if (!cancelled) setCompanies(data.companies);
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : 'unknown');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [reload]);

    return { companies, error };
}

const GROUP_ORDER: OsCompanySummary['relationship'][] = ['internal', 'owned', 'client'];

export default function CompaniesModule() {
    return <WorkspaceNavigation><CompanyList /></WorkspaceNavigation>;
}
function CompanyList() {
    const wm = useWindowManager();
    const { companies, error } = useOsCompanies();
    const auth = useOsAuth();
    const [search, setSearch] = useState('');
    const [adding, setAdding] = useState<'owned' | 'client' | null>(null);

    if (error) return <div className="p-4 text-sm text-red-400">Failed to load companies: {error}</div>;
    if (companies === null) return <div className="p-4 text-sm text-text-secondary">Loading companies…</div>;
    const canAdd = auth.isManagerOrAdmin || auth.isAdmin;

    return (
        <div className="company-directory touch-comfort h-full overflow-y-auto">
            <header className="directory-heading"><div><h2>Companies</h2><p>Choose a business to see its team, work, and performance.</p></div>{canAdd && <SurfaceMenu label="Add company or client" items={[{id:'owned',label:'Our company',detail:'A business owned by your organization',icon:'overview',onSelect:()=>setAdding('owned')},{id:'client',label:'Client',detail:'A business your team works for',icon:'people',onSelect:()=>setAdding('client')}] }><SurfaceIcon name="plus" width={16}/>Add</SurfaceMenu>}</header>
            <label className="directory-search"><SurfaceIcon name="search" width={18}/><input aria-label="Find a company" placeholder="Find a company or website…" value={search} onChange={e=>setSearch(e.target.value)}/></label>
            {adding ? (
                <AddCompanyForm
                    key={adding}
                    relationship={adding}
                    onCancel={() => setAdding(null)}
                    onCreated={(company) => {
                        setAdding(null);
                        wm.open('company', { payload: { companyId: company.id, companyName: company.name } });
                    }}
                />
            ) : null}
            {companies.length === 0 && !adding ? <div className="p-4 text-sm text-text-secondary">No companies yet.{canAdd ? ' Use Add company or Add client above.' : ''}</div> : null}
            {GROUP_ORDER.map((rel) => {
                const query = search.trim().toLowerCase();
                const group = companies.filter((c) => c.relationship === rel && (!query || [c.name,c.domain,c.devUrl,...(c.websites??[])].some(v=>v?.toLowerCase().includes(query))));
                if (group.length === 0) return null;
                return (
                    <section key={rel}>
                        <h3 className="px-4 pt-3 pb-1 text-[11px] uppercase tracking-wider text-text-secondary">
                            {RELATIONSHIP_LABEL[rel]}
                        </h3>
                        <ul className="divide-y divide-border">
                            {group.map((c) => {
                                const connected = c.connections.connected ?? 0;
                                const attention = (c.connections.needs_reauth ?? 0) + (c.connections.error ?? 0);
                                const total = Object.values(c.connections).reduce((a, b) => a + b, 0);
                                return (
                                    <li key={c.id}>
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                wm.open('company', { payload: { companyId: c.id, companyName: c.name } });
                                            }}
                                            className="directory-row w-full px-4 py-3 hover:bg-background-card cursor-pointer flex items-center gap-3 text-left"
                                        >
                                            <span
                                                aria-hidden
                                                className="h-2.5 w-2.5 rounded-full flex-shrink-0"
                                                style={{ backgroundColor: c.color ?? '#64748b' }}
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="block text-sm text-text-primary truncate">{c.name}</span>
                                                <span className="block text-xs text-text-secondary truncate">
                                                    {c.domain ?? c.devUrl ?? 'No domain yet'}
                                                </span>
                                            </span>
                                            {total > 0 ? (
                                                <span
                                                    className={`text-[11px] flex-shrink-0 ${attention ? 'text-amber-400' : 'text-text-secondary'}`}
                                                >
                                                    {connected}/{total} connected{attention ? ` · ${attention} need attention` : ''}
                                                </span>
                                            ) : null}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                );
            })}
            {search.trim() && !companies.some(c=>[c.name,c.domain,c.devUrl,...(c.websites??[])].some(v=>v?.toLowerCase().includes(search.trim().toLowerCase()))) && <p className="p-5 text-sm text-text-secondary" role="status">No companies match this search.</p>}
            {auth.isAdmin ? <ArchivedCompanies /> : null}
        </div>
    );
}

/** Archived companies (Administrators): hidden everywhere else, kept in full, and restorable here. */
function ArchivedCompanies() {
    const [open, setOpen] = useState(false);
    const [rows, setRows] = useState<OsCompanySummary[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res = await fetch('/api/os/companies?archived=1').catch(() => null);
        const body = (await res?.json().catch(() => null)) as { companies?: OsCompanySummary[]; error?: string } | null;
        if (!res?.ok) return setError(body?.error ?? 'Could not load archived companies.');
        setRows(body?.companies ?? []);
        setError(null);
    }, []);
    useEffect(() => {
        if (!open) return;
        const refresh = () => void load();
        refresh();
        window.addEventListener('nucleas:companies-changed', refresh);
        return () => window.removeEventListener('nucleas:companies-changed', refresh);
    }, [open, load]);
    const restore = async (company: OsCompanySummary) => {
        setBusy(company.id);
        const res = await fetch(`/api/os/companies/${company.id}/archive`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: false }) }).catch(() => null);
        setBusy(null);
        if (!res?.ok) return setError(((await res?.json().catch(() => ({}))) as { error?: string } | undefined)?.error ?? 'Could not restore it.');
        window.dispatchEvent(new Event('nucleas:companies-changed'));
    };
    return (
        <section className="border-t border-border px-4 py-3">
            <button type="button" className="text-[11px] uppercase tracking-wider text-text-secondary hover:text-text-primary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? '▾' : '▸'} Archived{rows ? ` (${rows.length})` : ''}
            </button>
            {open ? (
                <div className="mt-2 space-y-2 text-sm">
                    {error ? <ErrorMessage className="text-xs text-red-400">{error}</ErrorMessage> : null}
                    {rows === null ? <p className="text-xs text-text-secondary">Loading…</p> : rows.length === 0 ? <p className="text-xs text-text-secondary">No archived companies.</p> : (
                        <ul className="divide-y divide-border">
                            {rows.map((c) => (
                                <li key={c.id} className="flex items-center gap-3 py-2">
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate">{c.name}</span>
                                        <span className="block truncate text-xs text-text-secondary">{RELATIONSHIP_LABEL[c.relationship]}{c.domain ? ` · ${c.domain}` : ''}</span>
                                    </span>
                                    <button type="button" className="ui-button text-xs" disabled={busy !== null} onClick={() => void restore(c)}>{busy === c.id ? 'Restoring…' : 'Restore'}</button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            ) : null}
        </section>
    );
}
