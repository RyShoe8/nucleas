import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile } from '@/lib/companies/companyProfile';
import { recordActivity } from '@/lib/companies/activityLog';
import { CompanyPlan } from '@/lib/models/CompanyPlan';

export const dynamic = 'force-dynamic';

type Row = { _id: Types.ObjectId; topic: string; plan: string; participants: string[]; createdAt: Date };
const view = (p: Row) => ({ id: String(p._id), topic: p.topic, plan: p.plan, participants: p.participants, createdAt: p.createdAt.toISOString() });

/** Plans finalized in this company's team meetings, newest first. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!(await getCompanyProfile(viewer, id))) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
  const plans = await CompanyPlan.find({ organizationId: viewer.organizationId, companyId: id }).sort({ createdAt: -1 }).limit(20).lean<Row[]>();
  return NextResponse.json({ plans: plans.map(view) }, { headers: { 'Cache-Control': 'no-store' } });
}

const finalize = z.object({
  topic: z.string().trim().min(1).max(6000),
  plan: z.string().trim().min(1).max(40_000),
  participants: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  sessionId: z.string().regex(/^[\w-]{8,64}$/).optional(),
});

/** Finalize: saves the plan the meeting agreed on. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireCompanyViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  const { id } = await params;
  if (!(await getCompanyProfile(viewer, id))) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
  const parsed = finalize.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const saved = await CompanyPlan.create({ organizationId: viewer.organizationId, companyId: id, userId: viewer.userId, ...parsed.data });
  await recordActivity({ organizationId: viewer.organizationId, companyId: id, kind: 'company', title: 'Meeting plan finalized', detail: parsed.data.topic.slice(0, 200), actorUserId: viewer.userId });
  return NextResponse.json({ plan: view(saved.toObject() as Row) });
}
