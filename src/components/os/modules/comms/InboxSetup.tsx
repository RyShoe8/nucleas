'use client';

import { useState } from 'react';
import { api, post, shortDate, type Inbox, type InboxesResponse } from './types';

const patch = (url: string, body: unknown) => api(url, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const remove = (url: string) => api(url, { method: 'DELETE' });

/**
 * Setting up Comms: make a Personal inbox, add a Team inbox an administrator made, and (for owners, leads and
 * administrators) manage members and the accounts in each inbox.
 */
export default function InboxSetup({ data, onChanged }: { data: InboxesResponse; onChanged: () => void }) {
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [kind, setKind] = useState<'personal' | 'team'>('personal');
    const [name, setName] = useState('');
    const [companyId, setCompanyId] = useState('');

    const run = async (work: () => Promise<{ ok: boolean; error?: string }>) => {
        setBusy(true);
        const res = await work();
        setBusy(false);
        if (!res.ok) setError(res.error ?? 'Something went wrong.');
        else {
            setError(null);
            onChanged();
        }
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
                <p className="text-xs text-text-secondary mt-0.5">Inboxes, the accounts in them, and who works in each. Email accounts are connected in Mail.</p>
            </header>
            {error ? <p className="text-xs text-amber-400" role="alert">{error}</p> : null}

            <section className="space-y-2">
                <h3 className="text-sm font-semibold text-text-primary">New inbox</h3>
                <p className="text-xs text-text-secondary">A Personal inbox is yours alone. A Team inbox is shared: once an administrator makes one, everyone who works on its company can add it to their Comms.</p>
                <div className="flex flex-wrap gap-2 items-center">
                    <select aria-label="Inbox type" value={kind} onChange={(e) => setKind(e.target.value as 'personal' | 'team')} className="h-9 px-2 rounded-md border border-border bg-background-elevated">
                        <option value="personal">Personal</option>
                        {data.canCreateTeam ? <option value="team">Team</option> : null}
                    </select>
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'team' ? 'e.g. Playbound community' : 'e.g. My Bluesky'} aria-label="Inbox name" className="h-9 px-3 rounded-md border border-border bg-background-elevated flex-1 min-w-40" />
                    {kind === 'team' ? (
                        <select aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} className="h-9 px-2 rounded-md border border-border bg-background-elevated">
                            <option value="">Whole organization</option>
                            {data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    ) : null}
                    <button type="button" disabled={busy || !name.trim()} onClick={() => void create()} className="h-9 px-4 rounded-md bg-primary text-white font-medium disabled:opacity-50">Create</button>
                </div>
                {!data.canCreateTeam ? <p className="text-xs text-text-secondary">Team inboxes are created by administrators.</p> : null}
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
    const free = data.connectable.filter((c) => !c.inboxName && (!inbox.companyId || c.companyId === inbox.companyId));
    const base = `/api/os/comms/inboxes/${inbox.id}`;
    return (
        <section className="rounded border border-border p-3 space-y-3">
            <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold flex-1">
                    {inbox.name} <span className="text-xs font-normal text-text-secondary">{inbox.kind === 'personal' ? 'Personal' : 'Team'}{inbox.companyName ? ` · ${inbox.companyName}` : ''}{inbox.myRole ? '' : ' · you manage it but are not a member'}</span>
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
                {inbox.sources.length ? (
                    <ul className="space-y-1">
                        {inbox.sources.map((s) => (
                            <li key={s.id} className="flex items-center gap-2 text-xs">
                                <span className="flex-1">
                                    Bluesky @{s.handle || 'account'}
                                    <span className="text-text-secondary">
                                        {s.needsReauth ? ' · needs reconnecting in the company’s integrations' : s.lastSyncAt ? ` · synced ${shortDate(s.lastSyncAt)}` : ' · first sync pending'}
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
                    <p className="text-xs text-text-secondary">Connect Bluesky in a company’s integrations first (handle and app password).</p>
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
