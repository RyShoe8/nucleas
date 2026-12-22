'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import SurfaceMenu from '../shell/SurfaceMenu';
import SurfaceIcon from '../shell/SurfaceIcon';

import { useCallback, useEffect, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { formatMetric } from './CompanySnapshot';
import type { TodayRow } from '@/lib/metrics/query';
import TodayModule from './TodayModule';
import AddCompanyForm from './AddCompanyForm';
import { RELATIONSHIP_LABEL, type OsCompanySummary } from './companyTypes';
import WorkspaceNavigation from './workspace/WorkspaceNavigation';
import { nameOf, useTeamWork } from './teams/useTeamWork';
import { teamRoleFor } from '@/lib/companies/teamRoles';
import { spaceForRole } from '@/lib/os/shellNav';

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

/** Every company: as cards, or this week's numbers side by side. Opened for one part of a company (such as its connections), a card goes straight there. */
export default function CompaniesModule({ view: requested, section }: { view?: string; section?: string }) {
    const [view, setView] = useState(requested === 'week' ? 'week' : 'list');
    return <WorkspaceNavigation><div className="flex h-full min-h-0 flex-col">
        <nav className="surface-segments mx-4 mt-4 self-start sm:mx-8" aria-label="Companies view">{[['list', 'All companies'], ['week', 'This week']].map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</nav>
        <div className="min-h-0 flex-1">{view === 'week' ? <TodayModule onCompanies={() => setView('list')} /> : <CompanyList section={section} />}</div>
    </div></WorkspaceNavigation>;
}
function CompanyList({ section }: { section?: string }) {
    const wm = useWindowManager();
    const { companies, error } = useOsCompanies();
    const auth = useOsAuth();
    const [search, setSearch] = useState('');
    const [adding, setAdding] = useState<'owned' | 'client' | null>(null);
    const { jobs, mates, attention: waiting } = useTeamWork();

    const [headlines, setHeadlines] = useState<Map<string, TodayRow> | null>(null);
    const [metricsError, setMetricsError] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        setMetricsError(false);
        void fetch('/api/os/today?preview=1', { signal: controller.signal }).then(async response => {
            if (!response.ok) throw new Error();
            const { rows } = await response.json() as { rows: TodayRow[] };
            if (!controller.signal.aborted) setHeadlines(new Map(rows.map(row => [row.companyId, row])));
        }).catch(() => { if (!controller.signal.aborted) setMetricsError(true); });
        return () => controller.abort();
    }, [attempt]);

    if (error) return <div className="p-4 text-sm text-red-400">Failed to load companies: {error}</div>;
    if (companies === null) return <div className="p-4 text-sm text-text-secondary">Loading companies…</div>;
    const canAdd = auth.isManagerOrAdmin || auth.isAdmin;

    return (
        <div className="company-directory touch-comfort h-full overflow-y-auto p-4 sm:p-8">
            <header className="directory-heading"><div><h2>Companies and clients</h2><p>{section === 'connections' ? 'Choose a company to manage its connections.' : 'Teammates are shared across every company. Work for a company carries its color everywhere.'}</p></div>{canAdd && <SurfaceMenu label="Add company or client" items={[{id:'owned',label:'Our company',detail:'A business owned by your organization',icon:'overview',onSelect:()=>setAdding('owned')},{id:'client',label:'Client',detail:'A business your team works for',icon:'people',onSelect:()=>setAdding('client')}] }><SurfaceIcon name="plus" width={16}/>Add</SurfaceMenu>}</header>
            <label className="directory-search"><SurfaceIcon name="search" width={18}/><input aria-label="Find a company" placeholder="Find a company or website…" value={search} onChange={e=>setSearch(e.target.value)}/></label>
            {metricsError && <p role="status" className="mb-3 text-sm">Performance data could not be loaded. <button className="ui-button" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>}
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
                    <section key={rel} className="mb-7">
                        <h3 className="mb-2.5 text-[15px] font-semibold">{rel === 'client' ? 'Clients' : rel === 'owned' ? 'Our companies' : RELATIONSHIP_LABEL[rel]}</h3>
                        <div className="company-cards">
                            {group.map((c) => {
                                const connected = c.connections.connected ?? 0;
                                const attention = (c.connections.needs_reauth ?? 0) + (c.connections.error ?? 0);
                                const total = Object.values(c.connections).reduce((a, b) => a + b, 0);
                                const work = (jobs ?? []).filter(j => j.companyId === c.id && !['archived', 'rejected', 'done'].includes(j.status));
                                const roles = [...new Set(work.map(j => teamRoleFor(j)))];
                                const needs = waiting.filter(i => i.companyId === c.id).length;
                                const observed = headlines?.get(c.id)?.preview ?? [];
                                return (
                                    <article key={c.id} className="company-card"><button type="button" className="grid text-left" onClick={() => wm.open('company', { payload: { companyId: c.id, companyName: c.name, ...(section ? { section } : {}) } })}>
                                        <span className="company-band" style={{ background: c.color ?? '#5b6b63' }}>{c.name}</span>
                                        <span className="company-body">
                                            <span className="text-[13px] text-text-secondary">{c.domain ?? c.devUrl ?? 'No website yet'} · {RELATIONSHIP_LABEL[c.relationship]}</span>
                                            <span className="company-kpis">
                                                <span><b>{jobs ? work.length : '…'}</b> pieces of work</span>
                                                <span><b>{total ? `${connected}/${total}` : '0'}</b> connected{attention ? <em className="text-amber-400"> · {attention} to fix</em> : null}</span>
                                            </span>
                                            <span className="flex items-center gap-2">
                                                <span className="flex">{roles.slice(0, 6).map(r => <span key={r} className="company-face" title={nameOf(mates, r)} style={{ background: spaceForRole(r)?.color }}>{nameOf(mates, r)[0]}</span>)}</span>
                                                <span className="flex-1 text-[13px] text-text-secondary">{roles.length ? `${roles.length} ${roles.length === 1 ? 'teammate' : 'teammates'} working` : 'No work right now'}</span>
                                                {needs > 0 && <span className="company-need">{needs} need{needs === 1 ? 's' : ''} you</span>}
                                            </span>
                                        </span>
                                    </button>
                                    <button className="company-analytics" aria-label={`Open analytics for ${c.name}`} onClick={() => wm.open('company', { payload: { companyId: c.id, companyName: c.name, section: 'analytics' } })}>
                                        <strong>Analytics →</strong>
                                        <span>{observed.length ? 'Last 7 days · latest available counts' : metricsError ? 'Data unavailable' : headlines ? 'No headline metrics recorded' : 'Loading metrics…'}</span>
                                        {observed.map(m => <span key={m.key}>{m.label} <b>{m.unit === 'money' && m.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency }).format(m.current / 100) : formatMetric(m.unit, m.current)}</b>{m.asOf ? ` · ${m.asOf}` : m.coverage && m.coverage.observed < m.coverage.days ? ` · ${m.coverage.observed}/${m.coverage.days} days` : ''}</span>)}
                                    </button></article>
                                );
                            })}
                        </div>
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
