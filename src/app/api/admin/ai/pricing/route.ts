import { requirePlatformAdmin } from '@/lib/auth/requirePlatformAdmin';
import { loadAvailableModelPricing } from '@/lib/ai/pricing/availablePricing.server';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export async function GET() {
  const auth = await requirePlatformAdmin();
  if (auth.error) return auth.error;
  try {
    return noStoreJson(await loadAvailableModelPricing());
  } catch {
    return noStoreJson({ error: 'Could not load available providers and models. Verify the configured credentials and try again.' }, 502);
  }
}
