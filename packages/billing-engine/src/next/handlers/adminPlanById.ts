import { NextResponse } from 'next/server';
import { connectBillingDb } from '../../context';
import { SubscriptionPlanModel } from '../../models/SubscriptionPlan';
import { OrganizationSubscriptionModel } from '../../models/OrganizationSubscription';
import { archivePlanInStripe } from '../../stripe/archivePlanInStripe';
import { adminId, type IdParams, notFound, readBody } from './admin';
import { PlanSchema } from './adminPlans';

const PatchSchema = PlanSchema.partial();

export async function GET(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  await connectBillingDb();
  const plan = await SubscriptionPlanModel.findById(id).lean();
  if (!plan) return notFound();
  return NextResponse.json({ plan });
}

export async function PATCH(request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  const data = await readBody(request, PatchSchema);
  if (data instanceof Response) return data;
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No fields' }, { status: 400 });
  }
  await connectBillingDb();
  const $set = { ...data } as Record<string, unknown>;
  if ($set.archived === true) {
    $set.paused = true;
  }
  const plan = await SubscriptionPlanModel.findByIdAndUpdate(id, { $set }, { new: true });
  if (!plan) return notFound();
  return NextResponse.json({ plan });
}

export async function DELETE(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  await connectBillingDb();

  const plan = await SubscriptionPlanModel.findById(id);
  if (!plan) return notFound();

  const activeSubCount = await OrganizationSubscriptionModel.countDocuments({
    subscriptionPlanId: plan._id,
    status: { $in: ['active', 'trialing', 'past_due'] },
  });
  if (activeSubCount > 0) {
    return NextResponse.json(
      {
        error: `Cannot delete: ${activeSubCount} organization(s) have an active subscription on this plan. Archive the plan instead.`,
      },
      { status: 409 }
    );
  }

  const stripeProductId = plan.stripeProductId?.trim();
  if (stripeProductId && process.env.STRIPE_SECRET_KEY) {
    const archived = await archivePlanInStripe(plan);
    if (!archived.ok) {
      return NextResponse.json(
        { error: archived.error ?? 'Failed to archive plan in Stripe' },
        { status: 502 }
      );
    }
  }

  await SubscriptionPlanModel.findByIdAndDelete(id);
  return NextResponse.json({ deleted: true, id });
}
