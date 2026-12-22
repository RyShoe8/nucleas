import { NextResponse } from 'next/server';
import { connectBillingDb } from '../../context';
import { SubscriptionPlanModel } from '../../models/SubscriptionPlan';
import { adminId, type IdParams, notFound } from './admin';

export async function POST(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  await connectBillingDb();
  const src = await SubscriptionPlanModel.findById(id).lean();
  if (!src) return notFound();
  const latest = await SubscriptionPlanModel.findOne({ slug: src.slug })
    .sort({ version: -1 })
    .select('version')
    .lean();
  const nextVersion = (latest?.version ?? 0) + 1;
  const plan = await SubscriptionPlanModel.create({
    name: src.name,
    slug: src.slug,
    active: src.active,
    paused: false,
    interval: src.interval,
    basePriceCents: src.basePriceCents,
    additionalUserPriceCents: src.additionalUserPriceCents,
    includedUsers: src.includedUsers,
    description: src.description,
    badge: src.badge ?? '',
    maxSubscriptionSlots: src.maxSubscriptionSlots ?? 0,
    trialDays: src.trialDays ?? 0,
    archived: false,
    version: nextVersion,
    stripeProductId: '',
    stripeBasePriceId: '',
    stripeSeatPriceId: '',
  });
  return NextResponse.json({ plan });
}
