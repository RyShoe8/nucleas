import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { reviewPresence } from '@/lib/office/collaboration';

const schema = z.object({ action: z.enum(['begin', 'heartbeat', 'end']), sessionId: z.string().uuid(), jobId: z.string().regex(/^[a-f0-9]{24}$/i) }).strict();
export async function POST(request: NextRequest) {
    const viewer = await requireCompanyViewer(request);
    if (viewer instanceof NextResponse) return viewer;
    const input = schema.safeParse(await request.json().catch(() => null));
    if (!input.success) return NextResponse.json({ error: 'Invalid review presence.' }, { status: 400 });
    const active = await reviewPresence(viewer, input.data);
    return NextResponse.json({ active }, { headers: { 'Cache-Control': 'private, no-store' } });
}
