import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { actionSchema, GameIntegratorError, integratorView, mutateIntegrator } from '@/lib/gameIntegrator/service';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
export const maxDuration = 800;

function failure(error: unknown) {
  console.error('[game-integrator] request failed', error instanceof Error ? error.message : 'unknown');
  return NextResponse.json({ error: error instanceof GameIntegratorError || error instanceof Error ? error.message : 'Game integrator request failed.' }, { status: error instanceof GameIntegratorError ? error.status : 500 });
}

export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try { return noStoreJson(await integratorView(viewer, request.nextUrl.searchParams.get('companyId') ?? '')); }
  catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid action.' }, { status: 400 });
  try { return noStoreJson(await mutateIntegrator(viewer, parsed.data)); }
  catch (error) { return failure(error); }
}
