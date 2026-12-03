import 'server-only';
import { ProviderBillingAccount } from '@/lib/models/ProviderBillingAccount';
import { AiModelProfile } from '@/lib/models/AiModelProfile';
import { decryptModelSecret } from '@/lib/ai/modelSecrets';
import { fetchAccountBalance, isLowBalance } from './balanceApi';
import { attentionLink, type AttentionItem } from '@/lib/attention/types';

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
