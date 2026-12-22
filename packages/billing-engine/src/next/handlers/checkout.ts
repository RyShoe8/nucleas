import { NextResponse } from 'next/server';
import { z } from 'zod';
import { connectBillingDb, getBillingContext, getOrganizationModel } from '../../context';
import {
  checkoutErrorToResponse,
  createCheckoutSessionForOrganization,
} from '../../billing/createCheckoutSession';
import { readBody } from './admin';

const BodySchema = z
  .object({
    plan: z.enum(['basic', 'pro']).optional(),
    subscriptionPlanId: z.string().optional(),
    billingInterval: z.enum(['month', 'year']).optional(),
  })
  .refine((b) => b.plan !== undefined || Boolean(b.subscriptionPlanId?.trim()), {
    message: 'Provide plan (basic|pro) or subscriptionPlanId',
  });

export async function POST(request: Request) {
  const session = await getBillingContext().auth.getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const user = session.user;
  if (!user.organizationId) {
    return NextResponse.json({ error: 'Create an organization first' }, { status: 400 });
  }

  const data = await readBody(request, BodySchema);
  if (data instanceof Response) return data;

  try {
    await connectBillingDb();
    const OrganizationModel = getOrganizationModel();
    const org = await OrganizationModel.findById(user.organizationId);
    if (!org) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    }

    const { url } = await createCheckoutSessionForOrganization({
      org,
      userEmail: user.email,
      subscriptionPlanId: data.subscriptionPlanId,
      planSlug: data.plan,
      billingInterval: data.billingInterval,
    });

    return NextResponse.json({ url });
  } catch (err) {
    return checkoutErrorToResponse(err);
  }
}
