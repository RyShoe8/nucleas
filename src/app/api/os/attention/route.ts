import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { attentionFor } from '@/lib/attention/service';
import { AttentionPreference } from '@/lib/models/AttentionPreference';
import { attentionSnoozeKey, DIGEST_MINUTES } from '@/lib/attention/types';
import { AttentionSnooze } from '@/lib/models/AttentionSnooze';
import { signalChange } from '@/lib/redis/changes';
const headers = { 'Cache-Control': 'private, no-store' };
export async function POST(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = await request.json().catch(() => null);
  if (typeof body?.itemId !== 'string' || body.itemId.length > 300 || ![1, 3, 7].includes(body.days)) return NextResponse.json({ error: 'Choose a request and snooze for 1, 3 or 7 days.' }, { status: 400, headers });
  const items = await attentionFor(viewer);
  const snoozeKey = attentionSnoozeKey(body.itemId);
  if (!items.some(item => attentionSnoozeKey(item.id) === snoozeKey)) return NextResponse.json({ error: 'This request is no longer waiting for you.' }, { status: 404, headers });
  const until = new Date(Date.now() + body.days * 86400000);
  await AttentionSnooze.updateOne({ organizationId: viewer.organizationId, userId: viewer.userId, itemId: snoozeKey }, { $set: { until } }, { upsert: true, runValidators: true });
  await signalChange(String(viewer.organizationId), viewer.userId);
  return NextResponse.json({ ok: true, until: until.toISOString() }, { headers });
}
export async function GET(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const [items, preference] = await Promise.all([attentionFor(viewer), AttentionPreference.findOne({ organizationId: viewer.organizationId, userId: viewer.userId }).lean()]);
  return NextResponse.json({ userId: viewer.userId, items, soundEnabled: preference?.soundEnabled !== false, intervalMinutes: preference?.intervalMinutes ?? 0 }, { headers });
}
export async function PUT(request: NextRequest) {
  const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
  const body = await request.json().catch(() => null);
  if (typeof body?.soundEnabled === 'boolean' && body.intervalMinutes === undefined) {
    await AttentionPreference.updateOne({organizationId:viewer.organizationId,userId:viewer.userId},
      {$set:{soundEnabled:body.soundEnabled}}, {upsert:true,runValidators:true});
    await signalChange(String(viewer.organizationId),viewer.userId);
    return NextResponse.json({ok:true,soundEnabled:body.soundEnabled},{headers});
  }
  if (!DIGEST_MINUTES.includes(body?.intervalMinutes)) return NextResponse.json({ error: 'Choose one of the available email intervals.' }, { status: 400 });
  const minutes = body.intervalMinutes as number;
  await AttentionPreference.updateOne({ organizationId: viewer.organizationId, userId: viewer.userId }, { $set: { intervalMinutes: minutes, nextDigestAt: minutes ? new Date(Date.now() + minutes * 60_000) : null } }, { upsert: true, runValidators: true });
  await signalChange(String(viewer.organizationId), viewer.userId);
  return NextResponse.json({ ok: true, intervalMinutes: minutes }, { headers });
}
