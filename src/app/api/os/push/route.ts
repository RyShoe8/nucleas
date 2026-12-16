import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { PushDevice } from '@/lib/models/PushDevice';
import { deviceCount, subscribeDevice, unsubscribeDevice, vapidKeys } from '@/lib/push/send';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** The public key a browser needs to sign up for push, and how many of this person's devices are signed up. */
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const [{ publicKey }, devices] = await Promise.all([vapidKeys(), deviceCount(viewer)]);
  return NextResponse.json({ publicKey, devices }, { headers });
}

/** Signs this browser up for Needs You notifications. */
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => null)) ?? {};
  // Check the endpoint in a POST body so the private push address never enters URL logs.
  if (typeof body.checkEndpoint === 'string') {
    const active = await PushDevice.exists({ endpoint: body.checkEndpoint, userId: viewer.userId, organizationId: viewer.organizationId });
    return NextResponse.json({ active: Boolean(active) }, { headers });
  }
  const result = await subscribeDevice(viewer, body);
  return result.ok ? NextResponse.json({ ok: true }, { headers }) : NextResponse.json({ error: result.error }, { status: 400, headers });
}

/** Stops notifications on one browser. */
export async function DELETE(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = (await request.json().catch(() => ({}))) as { endpoint?: unknown };
  await unsubscribeDevice(viewer, body.endpoint);
  return NextResponse.json({ ok: true }, { headers });
}
