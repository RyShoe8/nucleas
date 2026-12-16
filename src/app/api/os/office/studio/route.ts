import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { orgTeammates } from '@/lib/companies/teammates';
import { officeRosterFilter } from '@/lib/office/roster';
import { canUserAccessClient } from '@/lib/utils/clientTeam';
import { signalChange } from '@/lib/redis/changes';
import Employee from '@/lib/models/Employee';
import Client from '@/lib/models/Client';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
type Shared = { _id: mongoose.Types.ObjectId; revision: number; tvOff?: boolean; pool?: { id: string; start: number } };
const rooms = () => mongoose.connection.db!.collection<Shared>('office3d');
const state = (room: Shared | null) => ({
  revision: room?.revision ?? 0, tv: !room?.tvOff, pool: room?.pool ?? null, now: Date.now(),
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
  const action = (await req.json().catch(()=>null))?.action;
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
