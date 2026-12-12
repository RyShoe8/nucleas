import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { readPageFacts } from '@/lib/publishing/pageFacts';

/** Recover cover art on demand for launch previews saved before images were recorded. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,200}$/i.test(slug)) return new Response(null, { status: 400 });
  const page = await readPageFacts('https://playbound.club/games/' + slug).catch(() => null);
  if (!page?.image) return new Response(null, { status: page ? 404 : 502 });
  return new Response(null, { status: 307, headers: { Location: page.image, 'Cache-Control': 'private, max-age=3600' } });
}
