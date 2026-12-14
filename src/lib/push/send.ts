import 'server-only';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { Types } from 'mongoose';
import { PushDevice, PushKey } from '@/lib/models/PushDevice';
import { loadCompanyViewer, type CompanyViewer } from '@/lib/companies/companyProfile';
import { attentionFor } from '@/lib/attention/service';
import { newForDevice, pushPayloadFor, rememberSent } from './payload';

const SUBJECT = 'https://nucleas.app';

/** The app's own VAPID keys: from env if set, otherwise made once and kept in the database. No outside account needed. */
export async function vapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pub = process.env.VAPID_PUBLIC_KEY?.trim(), priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  const fresh = generateVAPIDKeys();
  // Two servers starting at once both try; the first insert wins and both read it back.
  await PushKey.updateOne({ _id: 'vapid' }, { $setOnInsert: fresh }, { upsert: true }).catch(() => undefined);
  const row = await PushKey.findById('vapid').lean();
  return { publicKey: row!.publicKey, privateKey: row!.privateKey };
}

export async function subscribeDevice(viewer: CompanyViewer, body: { subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }; label?: unknown }) {
  const s = body.subscription;
  const endpoint = typeof s?.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.endpoint.length <= 1000 ? s.endpoint : null;
  const p256dh = typeof s?.keys?.p256dh === 'string' ? s.keys.p256dh : null, auth = typeof s?.keys?.auth === 'string' ? s.keys.auth : null;
  if (!endpoint || !p256dh || !auth) return { ok: false as const, error: 'This browser did not give a usable push address.' };
  // What is already waiting is on screen now; only later requests notify.
  const waiting = (await attentionFor(viewer).catch(() => [])).map(i => i.id);
  await PushDevice.updateOne({ endpoint }, { $set: { organizationId: viewer.organizationId, userId: new Types.ObjectId(viewer.userId), keys: { p256dh, auth }, label: typeof body.label === 'string' ? body.label.slice(0, 120) : '', sentIds: waiting } }, { upsert: true });
  return { ok: true as const };
}

export async function unsubscribeDevice(viewer: CompanyViewer, endpoint: unknown) {
  if (typeof endpoint !== 'string') return;
  await PushDevice.deleteOne({ endpoint, userId: new Types.ObjectId(viewer.userId) });
}

export async function deviceCount(viewer: CompanyViewer) {
  return PushDevice.countDocuments({ userId: new Types.ObjectId(viewer.userId) });
}

/** Called by the 5-minute attention job: pushes each person's new Needs You requests to their devices. */
export async function sendDuePush(send = sendNotification) {
  const devices = await PushDevice.find({}).sort({ userId: 1 }).limit(500).lean();
  if (!devices.length) return { devices: 0, sent: 0 };
  const keys = await vapidKeys();
  const vapidDetails = { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey };
  const byUser = new Map<string, typeof devices>();
  for (const d of devices) byUser.set(String(d.userId), [...(byUser.get(String(d.userId)) ?? []), d]);
  let sent = 0;
  for (const [userId, mine] of byUser) {
    const viewer = await loadCompanyViewer(userId).catch(() => null);
    if (!viewer) { await PushDevice.deleteMany({ userId: new Types.ObjectId(userId) }); continue; }
    const items = await attentionFor(viewer).catch(() => null);
    if (!items) continue;
    for (const device of mine) {
      if (String(device.organizationId) !== String(viewer.organizationId)) { await PushDevice.deleteOne({ _id: device._id }); continue; }
      const fresh = newForDevice(items, device.sentIds ?? []);
      let gone = false;
      for (const item of fresh) {
        try { await send({ endpoint: device.endpoint, keys: device.keys as { p256dh: string; auth: string } }, JSON.stringify(pushPayloadFor(item)), { TTL: 6 * 60 * 60, urgency: 'high', vapidDetails }); sent++; }
        catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) { gone = true; break; }
          console.error('[push] send failed', status ?? (e instanceof Error ? e.message : 'unknown'));
        }
      }
      if (gone) { await PushDevice.deleteOne({ _id: device._id }); continue; }
      if (fresh.length) await PushDevice.updateOne({ _id: device._id }, { $set: { sentIds: rememberSent(fresh.map(i => i.id), device.sentIds ?? []), lastSentAt: new Date() } });
    }
  }
  return { devices: devices.length, sent };
}
