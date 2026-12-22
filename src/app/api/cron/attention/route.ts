import { NextRequest } from 'next/server';
import connectDB from '@/lib/db/mongodb';
import { sendDueAttentionDigests } from '@/lib/attention/digest';
import { refreshBillingAccounts } from '@/lib/ai/billing/accounts';
import { sendDuePush } from '@/lib/push/send';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { cronDenied } from '@/lib/security/bearer';
export const runtime = 'nodejs';
export const maxDuration = 300;
export async function GET(request: NextRequest) {
  const denied = cronDenied(request);
  if (denied) return denied;
  await connectDB();
  await refreshBillingAccounts();
  const digests = await sendDueAttentionDigests();
  const push = await sendDuePush().catch(error => { console.error('[push] run failed', error instanceof Error ? error.message : 'unknown'); return null; });
  return noStoreJson({ ...digests, push });
}
