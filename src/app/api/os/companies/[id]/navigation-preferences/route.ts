import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile } from '@/lib/companies/companyProfile';
import { listNavigationPreferences, saveNavigationPreference, navigationPreferenceInput } from '@/lib/os/navigationLearning';
import { NavigationPreference } from '@/lib/models/NavigationPreference';
import { Types } from 'mongoose';
import { noStoreJson } from '@/lib/api/noStoreJson';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    const { id } = await params; if (!await getCompanyProfile(viewer, id)) return NextResponse.json({ error: 'Company not found' }, { status: 404 });
    return noStoreJson({ preferences: await listNavigationPreferences(viewer, id) });
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    const { id } = await params; if (!await getCompanyProfile(viewer, id)) return NextResponse.json({ error: 'Company not found' }, { status: 404 });
    const body = navigationPreferenceInput.safeParse(await request.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: 'Choose a phrase and a valid destination.' }, { status: 400 });
    try { await saveNavigationPreference(viewer, id, body.data); return NextResponse.json({ ok: true }); }
    catch { return NextResponse.json({ error: 'Could not save this preference. Remove an older one if you have reached the limit.' }, { status: 400 }); }
}
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    const { id } = await params; if (!await getCompanyProfile(viewer, id)) return NextResponse.json({ error: 'Company not found' }, { status: 404 });
    const key = request.nextUrl.searchParams.get('preference'); if (!key || !Types.ObjectId.isValid(key)) return NextResponse.json({ error: 'Invalid preference' }, { status: 400 });
    await NavigationPreference.deleteOne({ _id: key, organizationId: viewer.organizationId, userId: viewer.userId, companyId: id });
    return NextResponse.json({ ok: true });
}
