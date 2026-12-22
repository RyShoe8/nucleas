import { NextResponse } from 'next/server';
import { z } from 'zod';
import { connectBillingDb } from '../../context';
import { SubscriptionAddonModel } from '../../models/SubscriptionAddon';
import { readBody, requireAdmin } from './admin';

export const AddonSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/),
  interval: z.enum(['month', 'year', 'one_time']),
  priceCents: z.number().int().nonnegative(),
  description: z.string().optional(),
  active: z.boolean().optional(),
});

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  await connectBillingDb();
  const addons = await SubscriptionAddonModel.find().sort({ slug: 1 }).lean();
  return NextResponse.json({ addons });
}

export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const data = await readBody(request, AddonSchema);
  if (data instanceof Response) return data;
  await connectBillingDb();
  try {
    const addon = await SubscriptionAddonModel.create({
      name: data.name.trim(),
      slug: data.slug.trim().toLowerCase(),
      interval: data.interval,
      priceCents: data.priceCents,
      description: data.description?.trim() ?? '',
      active: data.active ?? true,
    });
    return NextResponse.json({ addon: addon.toObject() });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Create failed';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
