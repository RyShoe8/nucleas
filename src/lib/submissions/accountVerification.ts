import 'server-only';
import { Types } from 'mongoose';
import { WatchMailbox } from '@/lib/models/Watch';
import { GmailApi, refreshAccessToken } from '@/lib/mail/gmailClient';
import { parseAddressList, parseGmailMessage, type GmailMessage } from '@/lib/mail/gmailParse';
import { openSecret } from '@/lib/security/secretBox';
import { watchGoogleCredentials, watchMailboxPurpose } from '@/lib/watches/mailboxHealth';
import { validateSubmissionContact } from './inboxes';
import type { SubmissionContact } from './contact';
import { safeAccountLink, type AccountSecret } from './accountFlow';
import type { DirectoryAccountScope } from './directoryAccounts';

type Verification = NonNullable<AccountSecret['verification']>;
/** Mail never enters a model context. Only a recent, authenticated message for this address/site can supply a token. */
export function verificationFromMessage(raw: GmailMessage, scope: Pick<DirectoryAccountScope, 'origin' | 'email'>, since: number, kind: Verification['kind']): Verification | null {
    const message = parseGmailMessage(raw), received = Number(raw.internalDate);
    if (!Number.isFinite(received) || received < since || received > Date.now() + 60_000) return null;
    const headers = raw.payload?.headers ?? [];
    const host = new URL(scope.origin).hostname.replace(/^www\./, '');
    const fromDomain = message.from.email.split('@')[1]?.toLowerCase();
    // Mail may come from the site's parent domain (app.example.com sends from example.com) or a mail subdomain.
    const related = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`) && a.includes('.') && !/^(?:co|com|org|net|ac|gov)\.[a-z]{2}$/.test(a);
    if (!fromDomain || !related(fromDomain, host)) return null;
    const authentication = headers.find(header => header.name.toLowerCase() === 'authentication-results')?.value ?? '';
    const authenticatedDomain = authentication.match(/dmarc=pass\b[^;]*\bheader\.from=([^\s;]+)/i)?.[1]?.toLowerCase();
    if (!/^mx\.google\.com\s*;/i.test(authentication.trim()) || authenticatedDomain !== fromDomain) return null;
    const recipients = [...message.to, ...headers.filter(h => /^(delivered-to|x-original-to)$/i.test(h.name)).flatMap(h => parseAddressList(h.value))];
    if (!recipients.some(to => to.email.toLowerCase() === scope.email.toLowerCase())) return null;
    const subject = message.subject;
    if (!/verif|confirm|activat|sign.?in|log.?in|one.time/i.test(subject) || /reset|password changed|change (?:your )?email|invitation|invite/i.test(subject)) return null;
    if (kind === 'code') {
        const codes = [...new Set([...message.bodyText.matchAll(/(?:verification|confirmation|activation|one.time|sign.?in|log.?in)\s*(?:code|pin)\s*(?:is|:|-)?\s*([A-Z0-9]{4,12})\b/gi)].map(match => match[1]))];
        return codes.length === 1 ? { kind, code: codes[0] } : null;
    }
    const decode = (s: string) => s.replace(/&amp;/gi, '&').replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex, dec) => String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)));
    const urls = [...new Set([
        ...[...message.bodyHtml.matchAll(/href=["']([^"']+)["']/gi)].map(match => decode(match[1])),
        ...[...message.bodyText.matchAll(/https:\/\/[^\s<>"']+/gi)].map(match => match[0].replace(/[).,]+$/, '')),
    ])].filter(url => {
        if (!safeAccountLink(url, scope.origin)) return false;
        const parsed = new URL(url);
        return /confirm|verif|activat|magic|sign.?in|log.?in/i.test(parsed.pathname + ' ' + [...parsed.searchParams.keys()].join(' '))
            && !/reset|password|change.?email|unsubscribe|delete/i.test(parsed.pathname + ' ' + [...parsed.searchParams.keys()].join(' '));
    });
    return urls.length === 1 ? { kind, url: urls[0] } : null;
}

export async function findAccountVerification(scope: DirectoryAccountScope, contact: SubmissionContact, since: number, kind: Verification['kind'], signal?: AbortSignal): Promise<Verification | null> {
    const org = new Types.ObjectId(scope.organizationId), company = new Types.ObjectId(scope.companyId);
    const checked = await validateSubmissionContact(org, company, contact);
    if (!checked.ok || checked.contact.email !== scope.email) throw Error(checked.ok ? 'The submission email changed.' : checked.error);
    if (contact.inboxKind !== 'watch') throw Error('Use a shared automation inbox for account verification.');
    const inbox = await WatchMailbox.findOne({ _id: contact.inboxId, organizationId: org, status: 'connected' }).select('+refreshTokenSealed emailAddress').lean();
    if (!inbox) throw Error('The submission inbox is no longer connected.');
    const tokens = await refreshAccessToken(openSecret(watchMailboxPurpose(inbox.emailAddress), inbox.refreshTokenSealed), watchGoogleCredentials());
    const api = new GmailApi(tokens.accessToken);
    const labels = new URL(scope.origin).hostname.replace(/^www\./, '').split('.');
    const base = labels.slice(/^(?:co|com|org|net|ac|gov)$/.test(labels.at(-2) ?? '') && labels.length > 2 ? -3 : -2).join('.');
    const q = `after:${Math.floor(since / 1000)} to:${JSON.stringify(scope.email)} from:${base}`;
    // Directory emails often take a minute; keep looking for up to about 75 seconds before giving up.
    const attempts = 15;
    for (let attempt = 0; attempt < attempts; attempt++) {
        signal?.throwIfAborted();
        const listed = await api.listMessageIds({ q, maxResults: 5 });
        const messages = await Promise.all(listed.ids.map(id => api.getMessage(id)));
        const matches = messages.flatMap(message => { const found = verificationFromMessage(message, scope, since, kind); return found ? [found] : []; });
        const unique = [...new Map(matches.map(match => [JSON.stringify(match), match])).values()];
        if (unique.length > 1) throw Error('Multiple account verification messages matched. Review the submission inbox before continuing.');
        if (unique.length === 1) return unique[0];
        if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 5000));
    }
    return null;
}
