import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ChangePlanError,
  changeStripeSubscriptionPlan,
} from '../../billing/changeStripeSubscriptionPlan';
import { requireOwnerBilling } from '../../billing/requireOwnerSubscription';
import { getBillingContext } from '../../context';
import { readBody } from './admin';

const BodySchema = z.object({
  subscriptionPlanId: z.string().min(1),
  billingInterval: z.enum(['month', 'year']).optional(),
});

export async function POST(request: Request) {
  const gate = await requireOwnerBilling();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  const data = await readBody(request, BodySchema);
  if (data instanceof Response) return data;

  const session = await getBillingContext().auth.getSession();
  const userEmail = session?.user?.email;

  try {
    const result = await changeStripeSubscriptionPlan({
      org: gate.ctx.org,
      userEmail,
      subscriptionPlanId: data.subscriptionPlanId,
      billingInterval: data.billingInterval,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ChangePlanError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[change-plan]', err);
    return NextResponse.json({ error: 'Could not change plan' }, { status: 500 });
  }
}
