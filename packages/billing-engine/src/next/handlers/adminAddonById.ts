import { NextResponse } from 'next/server';
import { connectBillingDb } from '../../context';
import { SubscriptionAddonModel } from '../../models/SubscriptionAddon';
import { adminId, type IdParams, notFound, readBody } from './admin';
import { AddonSchema } from './adminAddons';

const PatchSchema = AddonSchema.partial();

export async function GET(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  await connectBillingDb();
  const addon = await SubscriptionAddonModel.findById(id).lean();
  if (!addon) return notFound();
  return NextResponse.json({ addon });
}

export async function PATCH(request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  const data = await readBody(request, PatchSchema);
  if (data instanceof Response) return data;
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No fields' }, { status: 400 });
  }
  const $set: Record<string, unknown> = {};
  if (data.name !== undefined) $set.name = data.name.trim();
  if (data.slug !== undefined) $set.slug = data.slug.trim().toLowerCase();
  if (data.interval !== undefined) $set.interval = data.interval;
  if (data.priceCents !== undefined) $set.priceCents = data.priceCents;
  if (data.description !== undefined) $set.description = data.description.trim();
  if (data.active !== undefined) $set.active = data.active;
  await connectBillingDb();
  const addon = await SubscriptionAddonModel.findByIdAndUpdate(id, { $set }, { new: true });
  if (!addon) return notFound();
  return NextResponse.json({ addon });
}

export async function DELETE(_request: Request, context: IdParams) {
  const id = await adminId(context);
  if (id instanceof Response) return id;
  await connectBillingDb();
  const addon = await SubscriptionAddonModel.findByIdAndUpdate(
    id,
    { $set: { active: false } },
    { new: true }
  );
  if (!addon) return notFound();
  return NextResponse.json({ addon, deactivated: true });
}
