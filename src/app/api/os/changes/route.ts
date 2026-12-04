import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { redisClient } from '@/lib/redis/client';
import { changeKey } from '@/lib/redis/changes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const redis = await redisClient();
  if (!redis) return new NextResponse(null, { status: 204 });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let finish = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      const endAt = Date.now() + 50_000;
      let previous: string | undefined;
      finish = () => { if (closed) return; closed = true; if (timer) clearTimeout(timer); request.signal.removeEventListener('abort', finish); try { controller.close(); } catch { /* Reader already cancelled. */ } };
      request.signal.addEventListener('abort', finish, { once: true });
      if (request.signal.aborted) { finish(); return; }
      const poll = async () => {
        if (closed) return;
        try {
          const version = JSON.stringify(await redis.mget(changeKey(String(viewer.organizationId)), changeKey(String(viewer.organizationId), viewer.userId)));
          if (closed) return;
          // Always refresh on reconnect: this catches signals lost during an outage or sleep.
          if (version !== previous) controller.enqueue(encoder.encode('event: changed\ndata: {}\n\n'));
          else controller.enqueue(encoder.encode(': heartbeat\n\n'));
          previous = version;
        } catch { finish(); return; }
        if (Date.now() >= endAt) finish();
        else if (!closed) timer = setTimeout(() => void poll(), 2500);
      };
      void poll();
    },
    cancel() { finish(); },
  });
  return new NextResponse(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
