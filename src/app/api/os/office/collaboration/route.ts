import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { reviewPresence } from '@/lib/office/collaboration';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { objectIdSchema } from '@nucleas/ai-contracts';

const schema = z.object({ action: z.enum(['begin', 'heartbeat', 'end']), sessionId: z.string().uuid(), jobId: objectIdSchema }).strict();
export async function POST(request: NextRequest) {
    const viewer = await requireCompanyViewer(request);
    if (viewer instanceof NextResponse) return viewer;
    const input = schema.safeParse(await request.json().catch(() => null));
    if (!input.success) return NextResponse.json({ error: 'Invalid review presence.' }, { status: 400 });
    const active = await reviewPresence(viewer, input.data);
    return noStoreJson({ active });
}
