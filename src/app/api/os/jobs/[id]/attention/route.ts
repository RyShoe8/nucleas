import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { setJobAttention } from '@/lib/attention/jobDismissal';
import { signalChange } from '@/lib/redis/changes';

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = await request.json().catch(() => null);
  if (!body || !['dismiss', 'restore'].includes(body.action)) return NextResponse.json({ error: 'Choose dismiss or restore.' }, { status: 400 });
  const { id } = await context.params;
  const result = await setJobAttention(viewer, id, body.runToken, body.action === 'restore');
  if (result.ok) await signalChange(String(viewer.organizationId), viewer.userId);
  return NextResponse.json(result, { status: result.ok ? 200 : result.status, headers: { 'Cache-Control': 'private, no-store' } });
}
