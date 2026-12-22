import 'server-only';
import { Types } from 'mongoose';
import { ContentWatch, WatchItem, WatchMailbox } from '@/lib/models/Watch';
import { sealSecret } from '@/lib/security/secretBox';
import { GmailApi } from '@/lib/mail/gmailClient';
import { googleAuthUrl, googleTokenRequest } from '@/lib/google/oauth';
import { oauthRedirectUri, signOAuthState, verifyOAuthState } from '@/lib/integrations/oauth';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import { watchGoogleCredentials, watchMailboxPurpose } from './mailboxHealth';
import { canUseWatches, WATCHES_FORBIDDEN } from './access';

/**
 * Mailboxes for content watches. Each is connected on its own with read-only Gmail access (it can read mail and
 * nothing else), so a watch can monitor any address regardless of what the Mail window has connected.
 */

export const WATCH_GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const PURPOSE = 'watch-google';

export const watchRedirectUri = (requestUrl: string) => oauthRedirectUri(requestUrl, '/api/os/content/gmail/callback');

export const createWatchState = (userId: string, desktopFlow?: string) => signOAuthState(PURPOSE, { userId, desktopFlow });

export const verifyWatchState = (token: string) => verifyOAuthState(PURPOSE, token);

export const googleCredentials = watchGoogleCredentials;

export const buildWatchAuthUrl = (options: { clientId: string; redirectUri: string; state: string; loginHint?: string }) =>
  googleAuthUrl({ ...options, scopes: [WATCH_GMAIL_SCOPE], pickAccount: true });

export type ConnectResult = { ok: true; emailAddress: string } | { ok: false; error: string };

/** Finishes Google sign-in: stores the refresh token (encrypted) for the account that signed in. */
export async function completeWatchMailbox(viewer: CompanyViewer, input: { code: string; redirectUri: string }, fetchImpl: typeof fetch = fetch): Promise<ConnectResult> {
  if (!canUseWatches(viewer)) return { ok: false, error: WATCHES_FORBIDDEN };
  const { clientId, clientSecret } = googleCredentials();
  const res = await googleTokenRequest({ grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri }, { clientId, clientSecret }, fetchImpl);
  if (!res.ok) {
    // Google's error code (for example redirect_uri_mismatch or invalid_client) says exactly what to fix.
    const detail = (await res.json().catch(() => ({}))) as { error?: unknown };
    const code = typeof detail.error === 'string' && /^[a-z_]{3,40}$/.test(detail.error) ? detail.error : String(res.status);
    return { ok: false, error: `Google did not accept the sign-in (${code}). Please try again.` };
  }
  const tokens = (await res.json()) as { access_token?: string; refresh_token?: string; scope?: string };
  if (!tokens.access_token || !tokens.refresh_token) return { ok: false, error: 'Google did not grant lasting access. Try again and approve the request.' };
  if (!(tokens.scope ?? '').includes(WATCH_GMAIL_SCOPE)) return { ok: false, error: 'Gmail read access was not granted. Try again and approve it.' };
  let reason = '';
  const profile = await new GmailApi(tokens.access_token, fetchImpl).profile().catch((error: unknown) => {
    reason = error instanceof Error ? error.message.slice(0, 120) : '';
    return null;
  });
  const emailAddress = profile?.emailAddress?.toLowerCase();
  if (!emailAddress) return { ok: false, error: `Could not read the mailbox address from Google${reason ? ` (${reason})` : ''}.` };
  await WatchMailbox.updateOne(
    { organizationId: viewer.organizationId, emailAddress },
    { $set: { refreshTokenSealed: sealSecret(watchMailboxPurpose(emailAddress), tokens.refresh_token), status: 'connected', connectedByUserId: new Types.ObjectId(viewer.userId), connectedAt: new Date(), lastTokenCheckAt: new Date() }, $unset: { lastError: '', disconnectedAt: '', reauthNotifiedAt: '' } },
    { upsert: true }
  );
  return { ok: true, emailAddress };
}

export interface MailboxView {
  id: string;
  emailAddress: string;
  status: 'connected' | 'needs_reauth';
  lastError: string | null;
  watchCount: number;
}

export async function listMailboxes(viewer: CompanyViewer): Promise<MailboxView[] | null> {
  if (!canUseWatches(viewer)) return null;
  const rows = await WatchMailbox.find({ organizationId: viewer.organizationId }).sort({ emailAddress: 1 }).lean<{ _id: Types.ObjectId; emailAddress: string; status?: string; lastError?: string }[]>();
  const counts = await ContentWatch.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { organizationId: viewer.organizationId } }, { $group: { _id: '$mailboxId', n: { $sum: 1 } } }]);
  const byMailbox = new Map(counts.map((c) => [String(c._id), c.n]));
  return rows.map((r) => ({ id: String(r._id), emailAddress: r.emailAddress, status: r.status === 'needs_reauth' ? 'needs_reauth' : 'connected', lastError: r.lastError ?? null, watchCount: byMailbox.get(String(r._id)) ?? 0 }));
}

/** Removes a mailbox and the scanned emails stored from it. Watches that use it must be removed first. */
export async function removeMailbox(viewer: CompanyViewer, id: string): Promise<{ ok: true } | { ok: false; status: 400 | 403 | 404 | 409; error: string }> {
  if (!canUseWatches(viewer)) return { ok: false, status: 403, error: WATCHES_FORBIDDEN };
  if (!Types.ObjectId.isValid(id)) return { ok: false, status: 404, error: 'Mailbox not found.' };
  const mailbox = await WatchMailbox.findOne({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }).select('_id').lean();
  if (!mailbox) return { ok: false, status: 404, error: 'Mailbox not found.' };
  if (await ContentWatch.exists({ organizationId: viewer.organizationId, mailboxId: mailbox._id })) return { ok: false, status: 409, error: 'Remove the watches that use this mailbox first.' };
  await WatchItem.deleteMany({ organizationId: viewer.organizationId, mailboxId: mailbox._id });
  await WatchMailbox.deleteOne({ _id: mailbox._id });
  return { ok: true };
}
