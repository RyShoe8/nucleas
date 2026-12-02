'use client';

import { useState } from 'react';
import { api, post, shortDate, type Inbox, type InboxesResponse, type MailAccount } from './types';
import { beginDesktopConnection, type ConnectionResult } from '@/lib/os/desktopConnectionFlow';
import styles from './Comms.module.css';

const patch = (url: string, body: unknown) => api(url, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const remove = (url: string) => api(url, { method: 'DELETE' });

/**
 * Setting up Comms: connect private email, create or join a Team social inbox, and (for leads and
 * administrators) manage members and the accounts in each inbox.
 */
export default function InboxSetup({ data, mail, googleConfigured, googleRedirectUri, notice, onChanged }: { data: InboxesResponse; mail: MailAccount[] | null; googleConfigured: boolean; googleRedirectUri: string | null; notice: ConnectionResult | null; onChanged: () => void }) {
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const kind = 'team' as const;
    const [name, setName] = useState('');
    const [companyId, setCompanyId] = useState('');

    const run = async (work: () => Promise<{ ok: boolean; error?: string }>) => {
        setBusy(true);
        try {
            const res = await work();
            if (!res.ok) setError(res.error ?? 'Something went wrong.');
            else { setError(null); onChanged(); }
        } catch { setError('Could not connect. Please try again.'); }
        finally { setBusy(false); }
    };

    const create = () => run(async () => {
        const res = await post<{ id: string }>('/api/os/comms/inboxes', { kind, name, companyId: companyId || undefined });
        if (res.ok) setName('');
        return res;
    });

    const manageable = [...data.inboxes.filter((i) => i.canManage), ...data.administered];

    return (
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-8 text-sm max-w-3xl">
            <header>
                <h2 className="text-base font-semibold leading-tight">Setup</h2>
                <p className="text-sm text-text-secondary mt-1">Connect your accounts and choose who works in each inbox.</p>
            </header>
            {error ? <p className="text-xs text-amber-400" role="alert">{error}</p> : null}
            {notice ? <p className={notice.error ? 'text-amber-300' : 'text-text-primary'} role={notice.error ? 'alert' : 'status'}>{notice.message}</p> : null}
            {mail !== null ? <section className={`${styles.post} p-4 space-y-3`}>
                <h3 className="text-base font-semibold">Email accounts</h3>
                <p className="text-sm text-text-secondary">Sign in with Google, then return here. Your mailbox is private to you, including its messages and attachments.</p>
                {mail.map((account) => <div key={account.id} className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
                    <div className="flex-1 min-w-0">
                        <p className="font-medium break-all">{account.label || account.emailAddress}</p>
                        <p className="text-sm text-text-secondary break-all">{account.emailAddress}{account.needsReauth ? ' · Reconnection needed' : ' · Connected'}</p>
                    </div>
                    {account.needsReauth && googleConfigured ? <a className={styles.action} href={`/api/os/mail/google/start?returnTo=comms&email=${encodeURIComponent(account.emailAddress)}${account.companyId ? `&companyId=${encodeURIComponent(account.companyId)}` : ''}`} onClick={beginDesktopConnection} target="_blank" rel="noopener noreferrer">Reconnect Gmail</a> : null}
                </div>)}
                {googleConfigured ? <a href="/api/os/mail/google/start?returnTo=comms" onClick={beginDesktopConnection} target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-10 px-4 rounded-md bg-primary font-semibold">Connect Gmail</a> : <p className="text-amber-300">Google sign-in is not configured on the server.</p>}
                {googleRedirectUri ? <details className="text-sm">
                    <summary className="cursor-pointer text-text-secondary py-2">Google sign-in troubleshooting</summary>
                    <p className="mt-2 text-text-secondary">If Google shows redirect_uri_mismatch, add this exact URL under Authorized redirect URIs for the OAuth client used by Gmail in Google Cloud. Gmail has a different callback from Analytics and Nucleas sign-in.</p>
                    <input aria-label="Gmail authorized redirect URI" readOnly value={googleRedirectUri} onFocus={(event) => event.target.select()} className="w-full mt-3 px-3 py-2 border border-border rounded-md bg-background-elevated text-sm" />
                </details> : null}
            </section> : null}

            <section className="space-y-2">
                <h3 className="text-sm font-semibold text-text-primary">New inbox</h3>
                <p className="text-xs text-text-secondary">Social accounts are shared with the team. Create an inbox, connect an account, and teammates can add it to their Comms. Email remains private to its owner.</p>
                <div className="flex flex-wrap gap-2 items-center">
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder={'e.g. Playbound community'} aria-label="Inbox name" className="h-9 px-3 rounded-md border border-border bg-background-elevated flex-1 min-w-40" />
                    {kind === 'team' ? (
                        <select aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} className="h-9 px-2 rounded-md border border-border bg-background-elevated">
                            <option value="">Whole organization</option>
                            {data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    ) : null}
                    <button type="button" disabled={busy || !name.trim()} onClick={() => void create()} className="h-9 px-4 rounded-md bg-primary text-white font-medium disabled:opacity-50">Create</button>
                </div>
                {!data.canCreateTeam ? <p className="text-xs text-text-secondary">Social inboxes are shared with your team.</p> : null}
            </section>

            {data.available.length ? (
                <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-text-primary">Team inboxes you can add</h3>
                    <ul className="space-y-1">
                        {data.available.map((a) => (
                            <li key={a.id} className="flex items-center gap-2">
                                <span className="flex-1">{a.name}{a.companyName ? <span className="text-text-secondary"> · {a.companyName}</span> : null}</span>
                                <button type="button" disabled={busy} onClick={() => void run(() => patch(`/api/os/comms/inboxes/${a.id}`, { action: 'join' }))} className="h-7 px-2 rounded border border-border hover:bg-background-card">Add to my Comms</button>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            {data.inboxes.filter((i) => i.kind === 'team' && !i.canManage).map((i) => (
                <section key={i.id} className="flex items-center gap-2">
                    <span className="flex-1">{i.name} <span className="text-text-secondary">· member</span></span>
                    <button type="button" disabled={busy} onClick={() => void run(() => patch(`/api/os/comms/inboxes/${i.id}`, { action: 'leave' }))} className="h-7 px-2 rounded border border-border hover:bg-background-card">Leave</button>
                </section>
            ))}

            {manageable.map((inbox) => <ManageInbox key={inbox.id} inbox={inbox} data={data} busy={busy} run={run} />)}
        </div>
    );
}

function ManageInbox({ inbox, data, busy, run }: { inbox: Inbox; data: InboxesResponse; busy: boolean; run: (work: () => Promise<{ ok: boolean; error?: string }>) => Promise<void> }) {
    const [connectionId, setConnectionId] = useState('');
    const [handle, setHandle] = useState(''), [appPassword, setAppPassword] = useState('');
    const free = data.connectable.filter((c) => !c.inboxName && (!inbox.companyId || c.companyId === inbox.companyId));
    const base = `/api/os/comms/inboxes/${inbox.id}`;
    return (
        <section className="rounded border border-border p-3 space-y-3">
            <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold flex-1">
                    {inbox.name} <span className="text-xs font-normal text-text-secondary">{inbox.kind === 'personal' ? 'Legacy private inbox' : 'Team'}{inbox.companyName ? ` · ${inbox.companyName}` : ''}{inbox.myRole ? '' : ' · you manage it but are not a member'}</span>
                </h3>
                {inbox.kind === 'team' && !inbox.myRole ? <button type="button" disabled={busy} onClick={() => void run(() => patch(base, { action: 'join' }))} className="h-7 px-2 rounded border border-border text-xs hover:bg-background-card">Join</button> : null}
                {inbox.kind === 'team' && inbox.myRole ? <button type="button" disabled={busy} onClick={() => void run(() => patch(base, { action: 'leave' }))} className="h-7 px-2 rounded border border-border text-xs hover:bg-background-card">Leave</button> : null}
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => { if (window.confirm(`Delete "${inbox.name}" and its synced copy? The accounts stay connected to their companies.`)) void run(() => remove(base)); }}
                    className="h-7 px-2 rounded border border-red-400/50 text-xs text-red-400 hover:bg-red-400/10"
                >
                    Delete
                </button>
            </div>

            <div className="space-y-1">
                <h4 className="text-xs font-semibold text-text-secondary">Accounts</h4>
                {inbox.kind === 'team' ? <form className="space-y-2 rounded-lg border border-border p-3" onSubmit={event => { event.preventDefault(); void run(async () => {
                    const result = await post(`${base}/sources`, { handle, appPassword });
                    setAppPassword('');
                    if (result.ok) setHandle('');
                    return result;
                }); }}>
                    <h4 className="font-semibold">Connect Bluesky</h4>
                    <p className="text-sm text-text-secondary">Members of this inbox can read and reply from this account. Use an app password with direct-message access to include DMs.</p>
                    <label className="block text-sm">Bluesky handle<input className="ui-control block w-full mt-1" value={handle} onChange={e => setHandle(e.target.value)} placeholder="you.bsky.social" autoComplete="off" required /></label>
                    <label className="block text-sm">App password<input className="ui-control block w-full mt-1" type="password" value={appPassword} onChange={e => setAppPassword(e.target.value)} autoComplete="new-password" required /></label>
                    <button className="ui-button-primary" disabled={busy || !handle.trim() || !appPassword.trim()} type="submit">{busy ? 'Connecting…' : 'Connect account'}</button>
                </form> : <div className="space-y-2"><p className="text-sm text-text-secondary">This is an older private social inbox. Share it with your team to connect social accounts here. Its existing posts and messages will become available to teammates who join.</p><button className="ui-button" disabled={busy} onClick={() => { if(window.confirm('Make this social inbox and its existing messages available to the team?')) void run(() => patch(base, { action: 'share' })); }}>Share with team</button></div>}
                {inbox.sources.length ? (
                    <ul className="space-y-1">
                        {inbox.sources.map((s) => (
                            <li key={s.id} className="flex items-center gap-2 text-xs">
                                <span className="flex-1">
                                    Bluesky @{s.handle || 'account'}
                                    <span className="text-text-secondary">
                                        {s.needsReauth ? ' · needs reconnecting below' : s.lastSyncAt ? ` · synced ${shortDate(s.lastSyncAt)}` : ' · first sync pending'}
                                        {s.dmAccess === false ? ' · cannot read DMs (make an app password with DM access)' : ''}
                                        {s.lastSyncOk === false && s.lastSyncError && !s.needsReauth ? ` · ${s.lastSyncError}` : ''}
                                    </span>
                                </span>
                                <button type="button" disabled={busy} onClick={() => void run(() => remove(`${base}/sources/${s.id}`))} className="text-red-400 hover:underline">Remove</button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-xs text-text-secondary">No accounts yet.</p>
                )}
                {free.length ? (
                    <div className="flex gap-2 items-center">
                        <select aria-label="Account to add" value={connectionId} onChange={(e) => setConnectionId(e.target.value)} className="h-7 px-1 rounded-md border border-border bg-background-elevated text-xs flex-1">
                            <option value="">Add a Bluesky account…</option>
                            {free.map((c) => <option key={c.connectionId} value={c.connectionId}>{c.label}{c.companyName ? ` (${c.companyName})` : ''}</option>)}
                        </select>
                        <button type="button" disabled={busy || !connectionId} onClick={() => void run(async () => { const r = await post(`${base}/sources`, { connectionId }); if (r.ok) setConnectionId(''); return r; })} className="h-7 px-2 rounded bg-primary text-white text-xs disabled:opacity-50">Add</button>
                    </div>
                ) : data.connectable.length ? (
                    <p className="text-xs text-text-secondary">Every connected Bluesky account{inbox.companyId ? ' for this company' : ''} is already in an inbox.</p>
                ) : (
                    <p className="text-xs text-text-secondary">No shared company accounts are available to add. Connect a shared Bluesky account above.</p>
                )}
            </div>

            {inbox.kind === 'team' ? (
                <div className="space-y-1">
                    <h4 className="text-xs font-semibold text-text-secondary">Members</h4>
                    {inbox.members.length ? (
                        <ul className="space-y-1">
                            {inbox.members.map((m) => (
                                <li key={m.userId} className="flex items-center gap-2 text-xs">
                                    <span className="flex-1">{m.name}{m.userId === data.me ? ' (you)' : ''}</span>
                                    <select aria-label={`${m.name}'s role`} value={m.role} disabled={busy} onChange={(e) => void run(() => patch(base, { action: 'set_role', userId: m.userId, role: e.target.value }))} className="h-6 px-1 rounded-md border border-border bg-background-elevated">
                                        <option value="lead">Lead</option>
                                        <option value="member">Member</option>
                                    </select>
                                    {m.userId !== data.me ? <button type="button" disabled={busy} onClick={() => void run(() => patch(base, { action: 'remove_member', userId: m.userId }))} className="text-red-400 hover:underline">Remove</button> : null}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-xs text-text-secondary">Nobody has added this inbox yet.</p>
                    )}
                    <p className="text-xs text-text-secondary">People add this inbox themselves from Setup{inbox.companyName ? ` when they work on ${inbox.companyName}` : ''}.</p>
                </div>
            ) : null}
        </section>
    );
}
