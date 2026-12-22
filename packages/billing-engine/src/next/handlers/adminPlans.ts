import { NextResponse } from 'next/server';
import { z } from 'zod';
import { connectBillingDb } from '../../context';
import { SubscriptionPlanModel, type SubscriptionPlanDoc } from '../../models/SubscriptionPlan';
import { getPlanSubscriptionCapUsage } from '../../billing/planSubscriptionCap';
import { uniquePlanSlugForName } from '../../billing/planSlug';
import { readBody, requireAdmin } from './admin';

export const PlanSchema = z.object({
  name: z.string().min(1),
  interval: z.enum(['month', 'year', 'lifetime']),
  basePriceCents: z.number().int().nonnegative(),
  additionalUserPriceCents: z.number().int().nonnegative().optional(),
  includedUsers: z.number().int().min(1).optional(),
  description: z.string().optional(),
  badge: z.string().optional(),
  active: z.boolean().optional(),
  paused: z.boolean().optional(),
  maxSubscriptionSlots: z.number().int().nonnegative().optional(),
  trialDays: z.number().int().min(0).max(365).optional(),
  yearlyOffer: z
    .object({
      enabled: z.boolean(),
      basePriceCents: z.number().int().nonnegative(),
      additionalUserPriceCents: z.number().int().nonnegative(),
    })
    .optional(),
  onboardingCallsEnabled: z.boolean().optional(),
  archived: z.boolean().optional(),
});

async function enrichPlans(plans: SubscriptionPlanDoc[]) {
  return Promise.all(
    plans.map(async (p) => {
      const usage = await getPlanSubscriptionCapUsage(p);
      return {
        ...p,
        subscriptionCount: usage.used,
        slotsRemaining: usage.remaining,
        soldOut: usage.soldOut,
      };
    })
  );
}

export async function GET(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  await connectBillingDb();

  const url = new URL(request.url);
  const archived = url.searchParams.get('archived') === 'true';

  const plans = await SubscriptionPlanModel.find({ archived })
    .sort({ slug: 1, version: -1 })
    .lean<SubscriptionPlanDoc[]>();

  const enriched = await enrichPlans(plans);
  return NextResponse.json({ plans: enriched });
}

export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const data = await readBody(request, PlanSchema);
  if (data instanceof Response) return data;
  await connectBillingDb();
  const slug = await uniquePlanSlugForName(data.name);
  try {
    const plan = await SubscriptionPlanModel.create({
      ...data,
      slug,
      version: 1,
      additionalUserPriceCents: data.additionalUserPriceCents ?? 0,
      includedUsers: data.includedUsers ?? 1,
      description: data.description ?? '',
      badge: data.badge ?? '',
      active: data.active ?? true,
      paused: data.paused ?? false,
      maxSubscriptionSlots: data.maxSubscriptionSlots ?? 0,
      archived: data.archived ?? false,
    });
    return NextResponse.json({ plan });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Create failed';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
