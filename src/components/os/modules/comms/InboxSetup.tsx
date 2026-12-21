'use client';
import { askConfirm } from '@/lib/os/askConfirm';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

import { useState } from 'react';
import { api, post, type InboxesResponse, type MailAccount } from './types';
import { beginDesktopConnection, type ConnectionResult } from '@/lib/os/desktopConnectionFlow';
import styles from './Comms.module.css';

/**
 * Comms setup, as simple as the rules:
 * - Email: anyone connects a Personal email account (only them). Administrators can instead connect a Team account
 *   for a company, which everyone who works on that company gets.
 * - Social: every Bluesky account attached to a company you work on can be added to (or taken out of) your Comms.
 */
export default function InboxSetup({ data, mail, googleConfigured, googleRedirectUri, notice, onChanged }: { data: InboxesResponse; mail: MailAccount[] | null; googleConfigured: boolean; googleRedirectUri: string | null; notice: ConnectionResult | null; onChanged: () => void }) {
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [kind, setKind] = useState<'personal' | 'team'>('personal');
    const [companyId, setCompanyId] = useState('');

    const run = async (key: string, work: () => Promise<{ ok: boolean; error?: string }>) => {
        setBusy(key);
        try {
            const res = await work();
            if (!res.ok) setError(res.error ?? 'Something went wrong.');
            else { setError(null); onChanged(); }
        } catch { setError('Could not reach Nucleas. Please try again.'); }
        finally { setBusy(null); }
    };

    const team = data.isAdmin && kind === 'team';
    const connectUrl = `/api/os/mail/google/start?returnTo=comms${team ? `&visibility=team&companyId=${encodeURIComponent(companyId)}` : ''}`;
    const reconnectUrl = (a: MailAccount) => `/api/os/mail/google/start?returnTo=comms&email=${encodeURIComponent(a.emailAddress)}${a.companyId ? `&companyId=${encodeURIComponent(a.companyId)}` : ''}${a.visibility === 'team' ? '&visibility=team' : ''}`;
    const social = [...data.connectable].sort((a, b) => (a.companyName ?? '').localeCompare(b.companyName ?? '') || a.label.localeCompare(b.label));

    return (
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 text-sm max-w-2xl">
            <header>
                <h2 className="text-base font-semibold leading-tight">Setup</h2>
                <p className="text-sm text-text-secondary mt-1">Choose which email and social accounts show in your Comms.</p>
            </header>
            {error ? <ErrorMessage className="text-amber-300">{error}</ErrorMessage> : null}
            {notice ? <p className={notice.error ? 'text-amber-300' : 'text-text-primary'} role={notice.error ? 'alert' : 'status'}>{notice.message}</p> : null}

            {mail !== null ? (
                <section className={`${styles.post} p-4 space-y-4`}>
                    <div>
                        <h3 className="text-base font-semibold">Email accounts</h3>
                        <p className="text-sm text-text-secondary mt-1">
                            {data.isAdmin ? 'Personal accounts are only for you. Team accounts are shared with everyone who works on that company.' : 'Add your own email. Only you can see it.'}
                        </p>
                    </div>
                    {mail.length ? (
                        <ul className="divide-y divide-border border-y border-border">
                            {mail.map((a) => (
                                <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                                    <div className="flex-1 min-w-0">
                                        <p className="font-medium break-all">{a.emailAddress}</p>
                                        <p className="text-xs text-text-secondary mt-0.5">
                                            {a.visibility === 'team' ? `Team${a.companyName ? ` · ${a.companyName}` : ''}` : 'Personal'}
                                            {a.needsReauth ? ' · needs reconnecting' : ''}
                                            {!a.mine ? ' · added by an administrator' : ''}
                                        </p>
                                    </div>
                                    {a.mine && a.needsReauth && googleConfigured ? <a className={styles.action} href={reconnectUrl(a)} onClick={beginDesktopConnection} target="_blank" rel="noopener noreferrer">Reconnect</a> : null}
                                    {a.mine ? (
                                        <button
                                            type="button"
                                            className={styles.action}
                                            disabled={busy !== null}
                                            onClick={async () => { if (await askConfirm(`Remove ${a.emailAddress} and its synced mail from Nucleas? Nothing is deleted in Gmail.`, { confirm: 'Remove mailbox', danger: true })) void run(`mail:${a.id}`, () => api(`/api/os/mail/accounts/${a.id}`, { method: 'DELETE' })); }}
                                        >
                                            {busy === `mail:${a.id}` ? 'Removing…' : 'Remove'}
                                        </button>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    {googleConfigured ? (
                        <div className="flex flex-wrap items-center gap-2">
                            {data.isAdmin ? (
                                <>
                                    <select aria-label="Account type" value={kind} onChange={(e) => setKind(e.target.value as 'personal' | 'team')} className="h-10 px-2 rounded-md border border-border bg-background-elevated">
                                        <option value="personal">Personal</option>
                                        <option value="team">Team</option>
                                    </select>
                                    {kind === 'team' ? (
                                        <select aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} className="h-10 px-2 rounded-md border border-border bg-background-elevated">
                                            <option value="">Choose a company…</option>
                                            {data.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        </select>
                                    ) : null}
                                </>
                            ) : null}
                            {team && !companyId ? (
                                <span className="inline-flex items-center min-h-10 px-4 rounded-md bg-primary/40 font-semibold opacity-60" aria-disabled>Add email account</span>
                            ) : (
                                <a href={connectUrl} onClick={beginDesktopConnection} target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-10 px-4 rounded-md bg-primary font-semibold">Add email account</a>
                            )}
                        </div>
                    ) : (
                        <p className="text-amber-300">Google sign-in is not set up on the server yet.</p>
                    )}
                    {googleRedirectUri ? (
                        <details className="text-sm">
                            <summary className="cursor-pointer text-text-secondary py-1">Google sign-in troubleshooting</summary>
                            <p className="mt-2 text-text-secondary">If Google shows redirect_uri_mismatch, add this exact URL under Authorized redirect URIs for the Gmail OAuth client in Google Cloud.</p>
                            <input aria-label="Gmail authorized redirect URI" readOnly value={googleRedirectUri} onFocus={(event) => event.target.select()} className="w-full mt-2 px-3 py-2 border border-border rounded-md bg-background-elevated text-sm" />
                        </details>
                    ) : null}
                </section>
            ) : null}

            <section className={`${styles.post} p-4 space-y-4`}>
                <div>
                    <h3 className="text-base font-semibold">Social accounts</h3>
                    <p className="text-sm text-text-secondary mt-1">Bluesky accounts attached to the companies you work on. Add the ones you want in your Comms.</p>
                </div>
                {social.length ? (
                    <ul className="divide-y divide-border border-y border-border">
                        {social.map((c) => (
                            <li key={c.connectionId} className="flex flex-wrap items-center gap-3 py-3">
                                <div className="flex-1 min-w-0">
                                    <p className="font-medium break-all">@{c.label.replace(/^@/, '')}</p>
                                    <p className="text-xs text-text-secondary mt-0.5">Bluesky{c.companyName ? ` · ${c.companyName}` : ''}{c.locked ? ' · in someone’s personal inbox' : ''}</p>
                                </div>
                                {c.locked ? null : (
                                    <button
                                        type="button"
                                        disabled={busy !== null}
                                        onClick={() => void run(`social:${c.connectionId}`, () => post('/api/os/comms/accounts', { connectionId: c.connectionId, add: !c.added }))}
                                        className={c.added ? styles.action : 'inline-flex items-center min-h-[34px] px-3 rounded-md bg-primary font-semibold'}
                                    >
                                        {busy === `social:${c.connectionId}` ? 'Saving…' : c.added ? 'Remove from my Comms' : 'Add to my Comms'}
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-text-secondary">No Bluesky accounts are attached to your companies yet. They are connected in each company’s integrations.</p>
                )}
            </section>
        </div>
    );
}
