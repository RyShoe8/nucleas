import { NextResponse } from 'next/server';
import { connectBillingDb } from '../../context';
import { SubscriptionAddonModel } from '../../models/SubscriptionAddon';
import { syncAddonToStripe, type AddonForSync } from '../../stripe/syncAddonToStripe';
import { adminId, type IdParams, notFound } from './admin';

export async function POST(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  if (!process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
  }
  await connectBillingDb();
  const addon = await SubscriptionAddonModel.findById(id);
  if (!addon) return notFound();
  try {
    const ids = await syncAddonToStripe(addon as AddonForSync);
    addon.set(ids);
    await addon.save();
    return NextResponse.json({ addon: addon.toJSON() });
  } catch (e) {
    console.error('[syncAddonToStripe]', e);
    const msg = e instanceof Error ? e.message : 'Stripe sync failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
