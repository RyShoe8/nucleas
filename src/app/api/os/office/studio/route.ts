import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { orgTeammates } from '@/lib/companies/teammates';
import { officeRosterFilter } from '@/lib/office/roster';
import { canUserAccessClient } from '@/lib/utils/clientTeam';
import { signalChange } from '@/lib/redis/changes';
import Employee from '@/lib/models/Employee';
import Client from '@/lib/models/Client';
import {FOCUS_PATTERN} from '@/lib/os/officeFocus';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
type Focus = { to: string; from: string; since: number; seen: number };
type Shared = { _id: mongoose.Types.ObjectId; revision: number; tvOff?: boolean; pool?: { id: string; start: number }; focus?: Record<string, Focus> };
const rooms = () => mongoose.connection.db!.collection<Shared>('office3d');
/** A person whose page stopped checking in for this long walks back to their desk. */
const FOCUS_STALE = 180_000;
const WALK_HOME = 60_000;
/** Where each person's character is headed, keyed like the scene's people (h:<userId>). Long gone people are left out: they sit at their desk or take breaks. */
function focusOf(room: Shared | null, now: number) {
  const out: Record<string, { to: string; from: string; since: number }> = {};
  for (const [user, f] of Object.entries(room?.focus ?? {})) {
    if (!f || typeof f.seen !== 'number') continue;
    if (f.seen > now - FOCUS_STALE) out[`h:${user}`] = { to: f.to, from: f.from, since: f.since };
    else if (f.to !== 'desk' && f.seen > now - FOCUS_STALE - WALK_HOME) out[`h:${user}`] = { to: 'desk', from: f.to, since: f.seen + FOCUS_STALE };
  }
  return out;
}
const state = (room: Shared | null, now = Date.now()) => ({
  revision: room?.revision ?? 0, tv: !room?.tvOff, pool: room?.pool ?? null, focus: focusOf(room, now), now,
});

export async function GET(req: NextRequest) {
  const v = await requireCompanyViewer(req);
  if (v instanceof NextResponse) return v;
  const org = v.organizationId;
  const [team, staff, posters, room] = await Promise.all([
    orgTeammates(org),
    Employee.find({...officeRosterFilter(String(org)), userId: {$ne:null}}).select('userId name role officeLook').sort({_id:1}).lean(),
    Client.find({organizationId:org, archivedAt:{$exists:false}}).select('assignedToEmployeeIds assignedToEmployeeId').sort({name:1,_id:1}).limit(6).lean(),
    rooms().findOne({_id:org}),
  ]);
  const people = staff.filter(p=>p.userId).map(p=>({id:String(p.userId),name:p.name.trim().split(/\s+/)[0],role:p.role,look:p.officeLook??null}));
  // Redact restricted posters in place so a permission difference never moves another poster.
  const slots = posters.map(c=>canUserAccessClient(c,{userRole:v.role,employeeId:v.employeeId})?String(c._id):null);
  const mates = Object.values(team).filter(t=>t.active).map(({role,name,roleName,showBreaks,look})=>({role,name,roleName,showBreaks,look}));
  return NextResponse.json({people,slots,mates,canEdit:v.role==='Administrator',...state(room)}, {headers});
}

export async function POST(req: NextRequest) {
  const v = await requireCompanyViewer(req);
  if (v instanceof NextResponse) return v;
  const body = await req.json().catch(()=>null);
  const action = body?.action;
  if (action==='focus') return focus(String(v.organizationId), v.organizationId, String(v.userId), body?.target);
  if (action!=='pool' && action!=='tv') return NextResponse.json({error:'Unknown office action.'},{status:400});
  const org = v.organizationId;
  const now = Date.now();
  if (action==='pool' && !await Employee.exists({...officeRosterFilter(String(org)),userId:v.userId}))
    return NextResponse.json({error:'No visible office character.'},{status:403});
  const store = rooms();
  await store.updateOne({_id:org},{$setOnInsert:{revision:0}},{upsert:true});
  const room = await store.findOneAndUpdate(
    {_id:org,...(action==='pool'?{$or:[{pool:{$exists:false}},{'pool.start':{$lte:now-60000}}]}:{})},
    [{$set:{revision:{$add:['$revision',1]},...(action==='tv'?{tvOff:{$not:[{$ifNull:['$tvOff',false]}]}}:{pool:{id:'h:'+v.userId,start:now}})}}],
    {returnDocument:'after',includeResultMetadata:false});
  if (!room) return NextResponse.json({error:'The pool table is in use. Try again shortly.'},{status:409,headers});
  await signalChange(String(org));
  return NextResponse.json(state(room),{headers});
}

/** Records what a person is looking at. The same place again only refreshes the check-in, so the walk is not restarted. */
async function focus(orgKey: string, org: mongoose.Types.ObjectId, user: string, target: unknown) {
  if (typeof target !== 'string' || !FOCUS_PATTERN.test(target) || !/^[a-z0-9]{1,40}$/i.test(user))
    return NextResponse.json({error:'Unknown office place.'},{status:400,headers});
  const now = Date.now(), key = `focus.${user}`, prev = `$${key}`;
  const fresh = {$gt:[{$ifNull:[`${prev}.seen`,0]},now-FOCUS_STALE]};
  const same = {$and:[fresh,{$eq:[`${prev}.to`,target]}]};
  const store = rooms();
  await store.updateOne({_id:org},{$setOnInsert:{revision:0}},{upsert:true});
  const room = await store.findOneAndUpdate({_id:org},[{$set:{
    revision:{$cond:[same,'$revision',{$add:['$revision',1]}]},
    [key]:{$cond:[same,
      {to:{$literal:target},from:`${prev}.from`,since:`${prev}.since`,seen:now},
      {to:{$literal:target},from:{$cond:[fresh,`${prev}.to`,'desk']},since:now,seen:now}]},
  }}],{returnDocument:'after',includeResultMetadata:false});
  if (room?.focus?.[user]?.since === now) await signalChange(orgKey);
  return NextResponse.json(state(room, now),{headers});
}
