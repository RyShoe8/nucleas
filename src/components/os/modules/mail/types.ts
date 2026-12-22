import type { MailAddress } from '@/lib/mail/gmailParse';

export type View = 'inbox' | 'unread' | 'starred' | 'sent' | 'all' | 'updates' | 'promotions' | 'suspicious' | 'spam';

export interface Account {
    id: string;
    emailAddress: string;
    label: string;
    color: string;
    companyId: string | null;
    companyName: string | null;
    unread: number;
    lastSyncAt: string | null;
    lastSyncOk: boolean | null;
    lastSyncError: string | null;
    needsReauth: boolean;
    /** personal: only its owner. team: everyone who works on its company. */
    visibility?: 'personal' | 'team';
    /** The viewer connected it (only they can reconnect or remove it). */
    mine?: boolean;
}

export const ACCOUNT_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#84a98c', '#ec4899', '#14b8a6', '#f97316'];

export const accountColor = (account: Pick<Account, 'color' | 'id'>, all: Account[]): string =>
    account.color || ACCOUNT_COLORS[Math.max(0, all.findIndex((a) => a.id === account.id)) % ACCOUNT_COLORS.length];

export const displayName = (a: MailAddress) => a.name || a.email || 'Unknown';

export function shortDate(iso: string): string {
    const d = new Date(iso);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return d.toLocaleDateString([], { year: '2-digit', month: 'short', day: 'numeric' });
}

export async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
    try {
        const res = await fetch(url, { cache: 'no-store', ...init });
        const data = (await res.json().catch(() => ({}))) as T & { error?: string };
        return res.ok ? { ok: true, data } : { ok: false, error: data.error ?? `Failed (${res.status})` };
    } catch {
        return { ok: false, error: 'Could not reach Nucleas.' };
    }
}

export const post = <T,>(url: string, body: unknown) => api<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
