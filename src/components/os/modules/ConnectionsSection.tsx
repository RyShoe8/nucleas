'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { useEffect, useState, type FormEvent, type MouseEvent } from 'react';
import { useOsAuth } from '@/hooks/os/useOsAuth';
import { DOMAIN_LABEL, type OsConnection } from './companyTypes';
import ResourcePicker from './ResourcePicker';
import WebhookSetup from './WebhookSetup';
import CodeRepositories from './CodeRepositories';

const PINNABLE_PROVIDERS: Record<string, string> = { googleads: 'Choose Ads account', ga4: 'Choose properties', gsc: 'Choose site', ahrefs: 'Choose project', adsense: 'Choose site', admanager: 'Choose network' };

const STATUS_STYLE: Record<string, string> = {
    connected: 'text-emerald-400 border-emerald-400/40',
    declared: 'text-text-secondary border-border',
    needs_reauth: 'text-amber-400 border-amber-400/40',
    error: 'text-red-400 border-red-400/40',
    disabled: 'text-text-secondary border-border',
};

const STATUS_LABEL: Record<string, string> = {
    connected: 'Connected',
    declared: 'Not connected',
    needs_reauth: 'Reconnect',
    error: 'Error',
    disabled: 'Disabled',
};


/** A company's connected services, managed in the company's settings. */
export default function ConnectionsSection({
    companyId,
    websites,
    connections,
    onChanged,
}: {
    companyId: string;
    websites: string[];
    connections: OsConnection[];
    onChanged: () => void;
}) {
    const auth = useOsAuth();
    return (
        <section>
            <h3 className="text-[11px] uppercase tracking-wider text-text-secondary mb-2">Integrations</h3>
            {connections.length === 0 ? (
                <p className="text-sm text-text-secondary">No integrations declared yet.</p>
            ) : (
                <ul className="rounded-md border border-border divide-y divide-border">
                    {connections.map((c) => (
                        <ConnectionRow key={c.id} companyId={companyId} websites={websites} connection={c} onChanged={onChanged} />
                    ))}
                </ul>
            )}
            {auth.isManagerOrAdmin ? <AddIntegration companyId={companyId} onAdded={onChanged} /> : null}
        </section>
    );
}

function AddIntegration({ companyId, onAdded }: { companyId: string; onAdded: () => void }) {
    const [providers, setProviders] = useState<{ id: string; name: string }[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const open = async () => {
        setError(null);
        const res = await fetch(`/api/os/companies/${companyId}/connections`);
        const data = (await res.json().catch(() => ({}))) as { providers?: { id: string; name: string }[]; error?: string };
        if (!res.ok) setError(data.error ?? `Failed (${res.status})`);
        else setProviders(data.providers ?? []);
    };

    const add = async (provider: string) => {
        const res = await fetch(`/api/os/companies/${companyId}/connections`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ provider }),
        });
        if (!res.ok) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            setError(data.error ?? `Failed (${res.status})`);
            return;
        }
        setProviders(null);
        onAdded();
    };

    if (providers === null) {
        return (
            <div className="mt-2">
                <button type="button" onClick={open} className="text-[11px] px-2 py-1 rounded border border-border hover:bg-background-card">
                    + Add integration
                </button>
                {error ? <span className="ml-2 text-[11px] text-red-400">{error}</span> : null}
            </div>
        );
    }
    return (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {providers.length === 0 ? (
                <span className="text-[11px] text-text-secondary">Every available integration is already added.</span>
            ) : (
                providers.map((p) => (
                    <button
                        key={p.id}
                        type="button"
                        onClick={() => add(p.id)}
                        className="text-[11px] px-2 py-1 rounded border border-border hover:bg-background-card"
                    >
                        + {p.name}
                    </button>
                ))
            )}
            <button type="button" onClick={() => setProviders(null)} className="text-[11px] px-2 py-1 text-text-secondary">
                Cancel
            </button>
            {error ? <span className="text-[11px] text-red-400">{error}</span> : null}
        </div>
    );
}

/**
 * Step two of linking Ad Manager: which of the company's websites the chosen network serves. Reports pull only these
 * websites (www. and the bare domain alike), and their numbers show under each website.
 */
function AdManagerWebsites({ companyId, websites, connection, canManage, onSaved }: { companyId: string; websites: string[]; connection: OsConnection; canManage: boolean; onSaved: () => void }) {
    const [chosen, setChosen] = useState<string[]>(connection.sites ?? []);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const saved = connection.sites ?? [];
    const changed = chosen.length !== saved.length || chosen.some((site) => !saved.includes(site));
    const save = async () => {
        setSaving(true);
        setError(null);
        const res = await fetch(`/api/os/companies/${companyId}/connections`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'admanager', sites: chosen }) }).catch(() => null);
        setSaving(false);
        if (!res?.ok) return setError(((await res?.json().catch(() => ({}))) as { error?: string } | undefined)?.error ?? 'Could not save.');
        onSaved();
    };
    return (
        <div className="mt-2 ml-[5.5rem] rounded border border-border p-2 text-xs">
            <p className="font-medium">Websites this network serves</p>
            <p className="mb-1 text-[11px] text-text-secondary">AdX reports pull only the websites ticked here.{saved.length ? '' : ' None are ticked yet, so nothing is pulled.'}</p>
            {websites.length ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {websites.map((site) => (
                        <label key={site} className="inline-flex items-center gap-1.5">
                            <input type="checkbox" checked={chosen.includes(site)} disabled={!canManage || saving}
                                onChange={(e) => setChosen((list) => (e.target.checked ? [...list, site] : list.filter((s) => s !== site)))} />
                            {site}
                        </label>
                    ))}
                </div>
            ) : <p className="text-[11px] text-text-secondary">Add the company&apos;s websites in its About section first.</p>}
            {canManage && changed ? (
                <button type="button" className="mt-2 h-7 rounded bg-primary px-3 text-[var(--nucleas-ink)] disabled:opacity-50" disabled={saving} onClick={() => void save()}>
                    {saving ? 'Saving…' : 'Save websites'}
                </button>
            ) : null}
            {error ? <ErrorMessage className="mt-1 text-[11px] text-red-400">{error}</ErrorMessage> : null}
        </div>
    );
}

function ConnectionRow({ companyId, websites, connection: c, onChanged }: { companyId: string; websites: string[]; connection: OsConnection; onChanged: () => void }) {
    const auth = useOsAuth();
    const [picking, setPicking] = useState(false);
    const [repositoriesOpen, setRepositoriesOpen] = useState(false);
    const [editing, setEditing] = useState(false);
    const [credential, setCredential] = useState('');
    // Subscription sources need their address as well; it is saved together with the token.
    const needsAddress = c.provider === 'subscriptions';
    const [address, setAddress] = useState('');
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [desktopFlow, setDesktopFlow] = useState<string | null>(null);
    function beginConnection(event: MouseEvent<HTMLAnchorElement>) {
        if (!window.nucleasDesktop) return;
        const flow = crypto.randomUUID().replaceAll('-', '');
        const url = new URL(event.currentTarget.href);
        url.searchParams.set('desktopFlow', flow);
        event.currentTarget.href = url.href;
        setDesktopFlow(flow);
        setMessage('Complete the connection in your browser. This window will refresh automatically.');
    }
    useEffect(() => {
        if (!desktopFlow) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        const deadline = Date.now() + 600_000;
        async function poll() {
            try {
                const res = await fetch(`/api/os/integrations/completion?flow=${desktopFlow}`, { signal: AbortSignal.timeout(10000) });
                const result = await res.json();
                if (cancelled) return;
                if (res.ok && result.complete && result.companyId === companyId) {
                    setMessage(result.message);
                    setDesktopFlow(null);
                    onChanged();
                    return;
                }
            } catch { /* Transient network failures can be retried within the bounded window. */ }
            if (cancelled) return;
            if (Date.now() >= deadline) {
                setDesktopFlow(null);
                setMessage('Connection timed out. Try connecting again.');
            } else timer = setTimeout(poll, 3000);
        }
        timer = setTimeout(poll, 3000);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [desktopFlow, companyId, onChanged]);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setMessage(null);
        try {
            const res = await fetch(`/api/os/connections/${c.id}/connect`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ credential: needsAddress ? `${address.trim()} ${credential.trim()}` : credential }),
            });
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            if (!res.ok) {
                setMessage(data.error ?? `Failed (${res.status})`);
                return;
            }
            setCredential('');
            setEditing(false);
            onChanged();
        } finally {
            setSaving(false);
        }
    };

    const canConnect = c.connectable && auth.isManagerOrAdmin;

    const remove = async () => {
        const warning =
            c.scope === 'org'
                ? `Remove ${c.providerName}? It is a shared account, so this removes it for every company.`
                : `Remove ${c.providerName} from this company? Its saved credential is deleted if nothing else uses it.`;
        if (!await askConfirm(warning, { confirm: 'Remove', danger: true })) return;
        const res = await fetch(`/api/os/connections/${c.id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            setMessage(data.error ?? `Failed (${res.status})`);
            return;
        }
        onChanged();
    };
    const detail = [
        c.scope === 'org' ? 'Shared account' : null,
        c.accountLabel,
        c.credentialHint,
        c.planLabel,
        c.provider === 'admanager' ? (['adsense', 'adx'] as const).map(channel => {
            const report = c.gamDemand?.[channel], label = channel === 'adx' ? 'AdX' : 'AdSense';
            return report ? label + ': ' + (report.status === 'observed' ? 'activity detected' : report.status === 'no_activity' ? 'no activity in checked dates' : 'report unavailable') : label + ': not checked yet';
        }).join(' · ') : null,
    ].filter(Boolean);

    return (
        <li className="connection-card">
            <div className="connection-card-heading flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-text-secondary w-20 flex-shrink-0">{DOMAIN_LABEL[c.domain] ?? c.domain}</span>
                <span className="text-sm flex-1 min-w-0 truncate">{c.providerName}</span>
                {c.planLimited ? (
                    <span className="text-[11px] px-1.5 py-0.5 rounded border text-amber-400 border-amber-400/40">Plan-limited</span>
                ) : null}
                <span className={`text-[11px] px-1.5 py-0.5 rounded border ${STATUS_STYLE[c.status] ?? STATUS_STYLE.declared}`}>
                    {c.provider === 'github' ? 'Managed per project' : STATUS_LABEL[c.status] ?? c.status}
                </span>
                {canConnect && !editing ? (
                    <button
                        type="button"
                        onClick={() => setEditing(true)}
                        className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card"
                    >
                        {c.status === 'connected' ? 'Replace key' : 'Connect'}
                    </button>
                ) : null}
                {c.provider === 'github' && auth.isManagerOrAdmin ? (
                    <button type="button" className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card" aria-expanded={repositoriesOpen} onClick={() => setRepositoriesOpen(open => !open)}>
                        {repositoriesOpen ? 'Hide repositories' : 'Connect repository'}
                    </button>
                ) : null}
                {c.signIn === 'google' && auth.isManagerOrAdmin && c.companyId ? (
                    <a
                        href={`/api/os/integrations/google/start?companyId=${encodeURIComponent(c.companyId)}&provider=${encodeURIComponent(c.provider)}`}
                        onClick={beginConnection}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Connect in your browser, then return here to see the updated status"
                        className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card"
                    >
                        {c.status === 'connected' ? 'Re-sign in' : 'Sign in with Google'}
                    </a>
                ) : null}
                {c.signIn === 'facebook' && auth.isManagerOrAdmin && c.companyId ? (
                    <a
                        href={`/api/os/integrations/facebook/start?companyId=${encodeURIComponent(c.companyId)}`}
                        onClick={beginConnection}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Connect in your browser, then return here to see the updated status"
                        className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card"
                    >
                        {c.status === 'connected' ? 'Log in again' : 'Log in with Facebook'}
                    </a>
                ) : null}
                {c.domain === 'social' && !c.connectable && !c.signIn && auth.isManagerOrAdmin ? (
                    <span className="text-[11px] px-2 py-0.5 rounded border border-border text-text-secondary" title="Nucleas can't post to this platform for you yet. Drafts are copied and posted by hand.">
                        Manual posting
                    </span>
                ) : null}
                {c.webhook && auth.isManagerOrAdmin && !editing ? (
                    <WebhookSetup connectionId={c.id} connected={c.status === 'connected'} onDone={onChanged} />
                ) : null}
                {PINNABLE_PROVIDERS[c.provider] && auth.isManagerOrAdmin && !editing && (c.status === 'connected' || c.signIn === 'google') ? (
                    <button
                        type="button"
                        onClick={() => setPicking((v) => !v)}
                        className="text-[11px] px-2 py-0.5 rounded border border-border hover:bg-background-card"
                    >
                        {PINNABLE_PROVIDERS[c.provider]}
                    </button>
                ) : null}
                {auth.isManagerOrAdmin && !editing ? (
                    <button
                        type="button"
                        onClick={remove}
                        title={`Remove ${c.providerName}`}
                        aria-label={`Remove ${c.providerName}`}
                        className="text-[11px] px-1.5 py-0.5 rounded text-text-secondary hover:text-red-400"
                    >
                        Remove
                    </button>
                ) : null}
            </div>
            {detail.length ? <p className="mt-2 text-xs text-text-secondary break-words">{detail.join(' · ')}</p> : null}
            {repositoriesOpen && c.provider === 'github' ? <div className="mt-3 rounded-lg border border-border p-3"><CodeRepositories companyId={companyId} compact /></div> : null}
            {c.lastError ? <p className="mt-2 text-xs text-red-400">{c.lastError}</p> : null}
            {editing ? (
                <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-2">
                    {needsAddress ? <input type="url" required value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Reporting address" placeholder="https://yoursite.com/api/…/subscriptions/v1" autoComplete="off" spellCheck={false} className="w-full h-8 px-2 rounded border border-border bg-background-elevated text-sm" autoFocus /> : null}
                    <input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={credential}
                        onChange={(e) => setCredential(e.target.value)}
                        placeholder={c.provider === 'bluesky' ? 'handle.bsky.social:xxxx-xxxx-xxxx-xxxx' : c.provider === 'facebook' ? 'Facebook Page access token' : needsAddress ? 'Read-only token' : `${c.providerName} API key`}
                        className="flex-1 min-w-0 h-8 px-2 rounded border border-border bg-background-elevated text-sm"
                        autoFocus={!needsAddress}
                    />
                    <button
                        type="submit"
                        disabled={saving || !credential.trim() || (needsAddress && !address.trim())}
                        className="h-8 px-3 rounded bg-primary text-[var(--nucleas-ink)] text-sm disabled:opacity-50"
                    >
                        {saving ? 'Verifying…' : 'Verify & save'}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setEditing(false);
                            setCredential('');
                            setMessage(null);
                        }}
                        className="h-8 px-2 text-sm text-text-secondary"
                    >
                        Cancel
                    </button>
                </form>
            ) : null}
            {picking ? (
                <ResourcePicker
                    companyId={companyId}
                    provider={c.provider}
                    onClose={() => setPicking(false)}
                    onPinned={() => {
                        setPicking(false);
                        onChanged();
                    }}
                />
            ) : null}
            {c.provider === 'admanager' && c.status === 'connected' ? <AdManagerWebsites companyId={companyId} websites={websites} connection={c} canManage={auth.isManagerOrAdmin} onSaved={onChanged} /> : null}
            {(editing || c.provider === 'admanager' || c.provider === 'googleads') && c.keyGuidance ? <p className="mt-1 ml-[5.5rem] text-[11px] text-text-secondary">{c.keyGuidance}</p> : null}
            {message ? <p className="mt-1 ml-[5.5rem] text-[11px] text-red-400">{message}</p> : null}
        </li>
    );
}
