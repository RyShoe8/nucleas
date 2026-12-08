import 'server-only';
import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { DirectoryAccount } from '@/lib/models/DirectoryAccount';
import { openSecret, sealSecret } from '@/lib/security/secretBox';
import { isSafePublicHttpsUrl } from '@/lib/ai/tools/ssrf';
import type { DirectoryAccountMode, DirectoryAccountReceipt } from './accountFlow';

export interface DirectoryAccountScope { organizationId: string; companyId: string; origin: string; email: string }
function scopeFor(scope: DirectoryAccountScope) {
    if (!Types.ObjectId.isValid(scope.organizationId) || !Types.ObjectId.isValid(scope.companyId) || !isSafePublicHttpsUrl(scope.origin) || new URL(scope.origin).origin !== scope.origin || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(scope.email)) throw Error('Invalid directory account scope.');
    return { organizationId: new Types.ObjectId(scope.organizationId), companyId: new Types.ObjectId(scope.companyId), origin: scope.origin, email: scope.email.toLowerCase() };
}
const purposeFor = (scope: DirectoryAccountScope) => `directory-account:${scope.organizationId}:${scope.companyId}:${scope.origin}:${scope.email.toLowerCase()}`;

export async function directoryAccountExists(scope: DirectoryAccountScope): Promise<boolean> {
    return Boolean(await DirectoryAccount.exists({ ...scopeFor(scope), state: { $ne: 'prepared' } }));
}
/** Persist before entering a password. An ambiguous registration is never recreated automatically. */
export async function directoryCredentials(scope: DirectoryAccountScope, mode: DirectoryAccountMode, attemptId: string) {
    const filter = scopeFor(scope);
    if (mode === 'register') {
        const password = `N9!${randomBytes(24).toString('base64url')}`;
        try { await DirectoryAccount.updateOne(filter, { $setOnInsert: { ...filter, passwordSealed: sealSecret(purposeFor(scope), password), state: 'prepared' } }, { upsert: true }); }
        catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
        const claimed = await DirectoryAccount.findOneAndUpdate({ ...filter, state: 'prepared' }, { $set: { state: 'registration_attempted', registrationAttemptId: attemptId, registrationAttemptedAt: new Date() } }, { new: true }).select('+passwordSealed').lean();
        if (!claimed) throw Error('Nucleas already attempted or completed this account registration. Use sign-in, or recover the account through the submission inbox; do not create it again.');
        if (!claimed.passwordSealed) throw Error('This existing account has no saved password. Sign in in the retained browser; do not register again.');
        return { email: filter.email, password: openSecret(purposeFor(scope), claimed.passwordSealed) };
    }
    const account = await DirectoryAccount.findOne({ ...filter, state: { $ne: 'prepared' } }).select('+passwordSealed').lean();
    if (!account) throw Error('Nucleas has no saved login for this email on this site. Use its registration option, or sign in yourself if an account already exists.');
    if (!account.passwordSealed) throw Error('This account already exists, but its password was entered manually and was not saved by Nucleas. Sign in in the retained browser, then Continue automation. Do not create another account.');
    return { email: filter.email, password: openSecret(purposeFor(scope), account.passwordSealed) };
}

export async function recordDirectoryAccount(scope: DirectoryAccountScope, receipt?: DirectoryAccountReceipt) {
    if (!receipt || receipt.origin !== scope.origin || receipt.email !== scope.email.toLowerCase()) return;
    const state = receipt.status === 'verified' ? 'verified' : receipt.status === 'signed_in' ? 'signed_in' : receipt.status === 'needs_attention' ? 'needs_attention' : 'registration_attempted';
    const confirmed = receipt.status === 'verified' || receipt.status === 'signed_in';
    await DirectoryAccount.updateOne(scopeFor(scope), { $set: { state, lastUsedAt: new Date(), ...(state === 'verified' ? { verifiedAt: new Date() } : {}) } }, { upsert: confirmed });
}
