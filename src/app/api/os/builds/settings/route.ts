import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { readBuildSettings, saveBuildSettings } from '@/lib/building/autoConfirm';

export const dynamic = 'force-dynamic';

/** A company's Building settings: today only auto-confirm (open the pull request and merge it when checks pass). */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const settings = await readBuildSettings(viewer, request.nextUrl.searchParams.get('companyId') ?? '');
  if (!settings) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
  return NextResponse.json(settings, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const parsed = z.object({ companyId: z.string().regex(/^[a-f\d]{24}$/i), autoConfirm: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid settings.' }, { status: 400 });
  const result = await saveBuildSettings(viewer, parsed.data.companyId, parsed.data.autoConfirm);
  return result.ok ? NextResponse.json(result) : NextResponse.json({ error: result.error }, { status: result.status });
}
