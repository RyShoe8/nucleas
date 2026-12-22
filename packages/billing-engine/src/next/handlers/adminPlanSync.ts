import { NextResponse } from 'next/server';
import { connectBillingDb } from '../../context';
import { SubscriptionPlanModel } from '../../models/SubscriptionPlan';
import { syncPlanToStripe, type PlanForSync } from '../../stripe/syncPlanToStripe';
import { adminId, type IdParams, notFound } from './admin';

export async function POST(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  if (!process.env.STRIPE_SECRET_KEY) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
  }
  await connectBillingDb();
  const plan = await SubscriptionPlanModel.findById(id);
  if (!plan) return notFound();
  try {
    const ids = await syncPlanToStripe(plan as PlanForSync);
    plan.set(ids);
    await plan.save();
    return NextResponse.json({ plan: plan.toJSON() });
  } catch (e) {
    console.error('[syncPlanToStripe]', e);
    const msg = e instanceof Error ? e.message : 'Stripe sync failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
