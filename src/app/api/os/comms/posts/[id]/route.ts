import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getPost } from '@/lib/comms/conversations';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };

/** One of our posts in full, with each commenter's conversation under it. */
export async function GET(request: NextRequest, { params }: Context) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const result = await getPost(viewer, (await params).id);
  return result.ok ? noStoreJson({ post: result.post, conversations: result.conversations }) : NextResponse.json({ error: result.error }, { status: result.status });
}
