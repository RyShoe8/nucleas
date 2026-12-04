import { Types } from 'mongoose';
import { probeAdManager } from '@/lib/integrations/google/probeAdManager';
import { after, NextRequest, NextResponse } from 'next/server';
import { listPinOptions, pinResource, pinAnalyticsProperties } from '@/lib/integrations/resourcePicker';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';

type Params = { params: Promise<{ id: string; provider: string }> };

/** Resources (GA4 properties, Search Console sites, Ahrefs projects) the connected accounts can see. Managers only. */
export async function GET(request: NextRequest, { params }: Params) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id, provider } = await params;
  const options = await listPinOptions(viewer, id, provider);
  if (!options) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(options);
}

/** Pin one of those resources to the company. */
export async function PUT(request: NextRequest, { params }: Params) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id, provider } = await params;
  const body = (await request.json().catch(() => ({}))) as { secretId?: unknown; externalId?: unknown; externalIds?: unknown; move?: unknown };
  if (provider === 'ga4' && Array.isArray(body.externalIds)) {
    if (typeof body.secretId !== 'string' || body.externalIds.some(id => typeof id !== 'string')) return NextResponse.json({ error: 'Choose an account and its properties.' }, { status: 400 });
    const result = await pinAnalyticsProperties(viewer, id, { secretId: body.secretId, externalIds: body.externalIds as string[] });
    if (result.ok) after(async () => { const { runCompanySync } = await import('@/lib/metrics/sync'); await runCompanySync({ _id: new Types.ObjectId(id), organizationId: viewer.organizationId }, { force: true }); });
    return NextResponse.json(result.ok ? { label: result.label } : { error: result.error }, { status: result.ok ? 200 : result.status });
  }
  if (typeof body.secretId !== 'string' || typeof body.externalId !== 'string') {
    return NextResponse.json({ error: 'secretId and externalId are required' }, { status: 400 });
  }
  const result = await pinResource(viewer, id, provider, { secretId: body.secretId, externalId: body.externalId, move: body.move === true });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (provider === 'admanager') after(() => probeAdManager(viewer.organizationId, id));
  return NextResponse.json({ label: result.label });
}

export const maxDuration = 300;
