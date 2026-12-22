import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { readWorkInventory } from '@/lib/work/inventory';
import { noStoreJson } from '@/lib/api/noStoreJson';
export const maxDuration = 120;
export async function GET(request: NextRequest) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    const companyId = request.nextUrl.searchParams.get('companyId') ?? '';
    try { return noStoreJson(await readWorkInventory(viewer, companyId)); }
    catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 409 }); }
}
