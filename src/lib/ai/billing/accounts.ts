import 'server-only';
import { ProviderBillingAccount } from '@/lib/models/ProviderBillingAccount';
import { AiModelProfile } from '@/lib/models/AiModelProfile';
import { decryptModelSecret } from '@/lib/ai/modelSecrets';
import { fetchAccountBalance, isLowBalance } from './balanceApi';
import { attentionLink, type AttentionItem } from '@/lib/attention/types';
import { AiCreditAlert } from '@/lib/ai/engine/health';

/** Provider refusals need attention even when balance reporting/thresholds are unavailable. */
export async function exhaustedCreditAttention(organizationId: string): Promise<AttentionItem[]> {
  const alerts = await AiCreditAlert.find({ organizationId }).sort({ since: 1 }).lean();
  if (!alerts.length) return [];
  const ids = alerts.map(a => a.profileId);
  const [profiles, accounts] = await Promise.all([
    AiModelProfile.find({ _id: { $in: ids }, enabled: true }).select('label provider').lean(),
    ProviderBillingAccount.find({ organizationId, profileIds: { $in: ids } }).select('name profileIds').lean(),
  ]);
  const seen = new Set<string>();
  return alerts.flatMap(alert => {
    const profile = profiles.find(p => String(p._id) === String(alert.profileId));
    if (!profile) return [];
    const account = accounts.find(a => a.profileIds.some(id => String(id) === String(alert.profileId)));
    const key = String(account?._id ?? profile._id);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id: `provider-refill:${key}:${alert.since.getTime()}`, companyId: '', companyName: 'Organization', employeeName: 'Billing',
      title: `${account?.name ?? profile.label}: refill API credits`,
      detail: 'The provider rejected a request for insufficient credits. This account is skipped for one hour; other eligible accounts handle work. Refill it in the provider billing portal. This notice clears after a successful model call.',
      since: alert.since.toISOString(), moduleId: 'ai-budgets', payload: {}, href: attentionLink('ai-budgets', {}) } satisfies AttentionItem];
  });
}

export async function refreshBillingAccounts(organizationId?: string, accountId?: string) {
  const now = new Date();
  const accounts = await ProviderBillingAccount.find({ ...(organizationId ? { organizationId } : {}), ...(accountId ? { _id: accountId } : {}), source: 'api', $or: [{ attemptedAt: { $lt: new Date(+now - 5 * 60000) } }, { attemptedAt: null }] }).sort({ attemptedAt: 1 }).select('_id').limit(20).lean();
  for (let offset = 0; offset < accounts.length; offset += 4) {
    await Promise.all(accounts.slice(offset, offset + 4).map(async row => {
    const account = await ProviderBillingAccount.findOneAndUpdate({ _id: row._id, $or: [{ refreshUntil: null }, { refreshUntil: { $lt: now } }] }, { $set: { refreshUntil: new Date(Date.now() + 30000), attemptedAt: new Date() } }, { new: true }).select('+secretCiphertext');
    if (!account) return;
    try {
      let encrypted = account.secretCiphertext;
      if (!encrypted && account.provider === 'deepseek') {
        const profile = await AiModelProfile.findOne({ _id: { $in: account.profileIds }, provider: 'deepseek', enabled: true }).select('secretCiphertext').lean();
        encrypted = profile?.secretCiphertext;
      }
      if (!encrypted) throw new Error(account.provider === 'openrouter' ? 'Add an OpenRouter management key.' : 'Link an enabled DeepSeek credential.');
      const balanceMicros = await fetchAccountBalance(account.provider, decryptModelSecret(encrypted), account.currency);
      // Re-read alert settings so a threshold edit during a fetch is respected.
      const current = await ProviderBillingAccount.findById(account._id).lean();
      if (!current || +current.updatedAt !== +account.updatedAt) return;
      const low = isLowBalance(balanceMicros, current.thresholdMicros, new Date());
      await ProviderBillingAccount.updateOne({ _id: account._id, updatedAt: current.updatedAt }, { $set: { balanceMicros, checkedAt: new Date(), error: null, refreshUntil: null, lowSince: low ? current.lowSince ?? new Date() : null } });
    } catch (error) {
      await ProviderBillingAccount.updateOne({ _id: account._id, updatedAt: account.updatedAt }, { $set: { error: error instanceof Error && /^(Balance check|OpenRouter requires|Add an|Link an|No valid|This provider)/.test(error.message) ? error.message : 'Balance check unavailable. Retry later.', refreshUntil: null } });
    }
    }));
  }
}

export async function lowBalanceAttention(organizationId: string): Promise<AttentionItem[]> {
  const accounts = await ProviderBillingAccount.find({ organizationId, thresholdMicros: { $ne: null }, lowSince: { $ne: null }, error: null }).lean();
  return accounts.filter(a => isLowBalance(a.balanceMicros, a.thresholdMicros, a.checkedAt)).map(a => {
    const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: a.currency });
    return { id: `provider-balance:${a._id}:${a.lowSince!.getTime()}`, companyId: '', companyName: 'Organization', employeeName: 'Billing', title: `${a.name}: low credit balance`, detail: `${money.format(a.balanceMicros! / 1e6)} remaining; alert threshold ${money.format(a.thresholdMicros! / 1e6)}. ${a.source === 'manual' ? 'Manually entered' : 'Provider reported'}.`, since: a.lowSince!.toISOString(), moduleId: 'ai-budgets', payload: {}, href: attentionLink('ai-budgets', {}) };
  });
}
