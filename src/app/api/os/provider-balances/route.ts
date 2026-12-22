import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Types } from 'mongoose';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { ProviderBillingAccount } from '@/lib/models/ProviderBillingAccount';
import { AiModelProfile } from '@/lib/models/AiModelProfile';
import { encryptModelSecret } from '@/lib/ai/modelSecrets';
import { refreshBillingAccounts } from '@/lib/ai/billing/accounts';
import { isLowBalance } from '@/lib/ai/billing/balanceApi';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { objectIdSchema } from '@nucleas/ai-contracts';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const input = z.object({ id: objectIdSchema.optional(), name: z.string().trim().min(1).max(100), provider: z.enum(['openai','google','anthropic','openrouter','deepseek','groq','together','fireworks','orcarouter_paid','custom']), profileIds: z.array(objectIdSchema).max(100), currency: z.enum(['USD','CNY']), source: z.enum(['api','manual','unavailable']), manualBalance: z.number().finite().min(-1e6).max(1e9).nullable().optional(), threshold: z.number().finite().min(0).max(1e9).nullable(), managementKey: z.string().trim().min(8).max(16000).regex(/^[^\r\n]+$/).optional() }).strict();

export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (viewer.role !== 'Administrator') return NextResponse.json({ error: 'Only organization administrators can view provider billing.' }, { status: 403 });
  const [accounts, profiles] = await Promise.all([
    ProviderBillingAccount.find({ organizationId: String(viewer.organizationId) }).select('-secretCiphertext').sort({ provider: 1, name: 1 }).lean(),
    AiModelProfile.find({ enabled: true, tier: 'commercial' }).select('label provider').lean(),
  ]);
  return noStoreJson({ accounts, profiles });
}

export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  if (viewer.role !== 'Administrator') return NextResponse.json({ error: 'Only organization administrators can manage provider billing.' }, { status: 403 });
  if (request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  const organizationId = String(viewer.organizationId);
  const body = await request.json().catch(() => null);
  if (body?.action === 'refresh') { await refreshBillingAccounts(organizationId); return NextResponse.json({ ok: true }); }
  const parsed = input.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Check the account name, currency, linked keys and amounts.' }, { status: 400 });
  const value = parsed.data;
  if (value.source === 'api' && !['openrouter','deepseek'].includes(value.provider)) return NextResponse.json({ error: 'Live account balances are supported for OpenRouter and DeepSeek.' }, { status: 400 });
  if (value.provider === 'openrouter' && value.currency !== 'USD') return NextResponse.json({ error: 'OpenRouter balances use USD.' }, { status: 400 });
  const keys = [...new Set(value.profileIds)];
  if (await AiModelProfile.countDocuments({ _id: { $in: keys }, provider: value.provider, tier: 'commercial' }) !== keys.length) return NextResponse.json({ error: 'Linked keys must belong to this provider.' }, { status: 400 });
  const existing = value.id ? await ProviderBillingAccount.findOne({ _id: value.id, organizationId }) : null;
  if (value.id && !existing) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  if (existing && (existing.provider !== value.provider || existing.currency !== value.currency)) return NextResponse.json({ error: 'Create a separate account to change provider or currency.' }, { status: 400 });
  const account = existing ?? new ProviderBillingAccount({ organizationId });
  const changedKeys = [...account.profileIds.map(String)].sort().join(',') !== [...keys].sort().join(',');
  if (account.source !== value.source || changedKeys) { account.balanceMicros = null; account.checkedAt = null; account.attemptedAt = null; account.error = null; }
  account.name = value.name; account.provider = value.provider; account.currency = value.currency; account.source = value.source; account.profileIds = keys.map(key => new Types.ObjectId(key));
  account.thresholdMicros = value.threshold == null ? null : Math.round(value.threshold * 1e6);
  if (value.managementKey) { account.secretCiphertext = encryptModelSecret(value.managementKey); account.attemptedAt = null; account.balanceMicros = null; account.checkedAt = null; account.error = null; }
  if (value.source === 'manual' && value.manualBalance != null) { account.balanceMicros = Math.round(value.manualBalance * 1e6); account.checkedAt = new Date(); account.error = null; }
  account.lowSince = !account.error && isLowBalance(account.balanceMicros, account.thresholdMicros, account.checkedAt) ? account.lowSince ?? new Date() : null;
  try { await account.save(); } catch (error) { if ((error as { code?: number }).code === 11000) return NextResponse.json({ error: 'A key is already linked to another billing account. Remove that link first.' }, { status: 409 }); throw error; }
  if (value.source === 'api') await refreshBillingAccounts(organizationId, String(account._id));
  return NextResponse.json({ ok: true });
}
