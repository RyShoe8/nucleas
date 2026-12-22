import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {getCompanyProfile,listCompanyProfiles} from '@/lib/companies/companyProfile';
import {AMENITIES} from '@/components/os/modules/office/officeActivities';
import {TEAM,TEAM_ROLES} from '@/lib/companies/teamRoles';
import {organizationOffice,visitOwnOfficeAvatar,officeMeeting,OfficeConflict} from '@/lib/office/service';
import {visibleSnapshot,type VisitTarget} from '@/lib/office/timeline';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { objectIdSchema } from '@nucleas/ai-contracts';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const commandSchema=z.object({companyId:objectIdSchema,role:z.enum(TEAM_ROLES).refine(role=>TEAM[role].active),memberId:objectIdSchema.optional(),target:z.string().max(120).refine(v=>v==='desk'||Object.hasOwn(AMENITIES,v)||/^object:[a-f0-9]{24}:\d{1,2}$/.test(v))}).strict();
const meetingSchema=z.object({kind:z.literal('meeting'),action:z.enum(['start','end']),id:z.string().regex(/^[a-z0-9-]{8,64}$/i),companyId:objectIdSchema,title:z.string().trim().min(1).max(160),
  participants:z.array(z.object({id:objectIdSchema,role:z.enum(TEAM_ROLES)}).strict()).max(TEAM_ROLES.length)}).strict();
const revision=z.number().int().nonnegative();
const walkSchema=z.object({kind:z.literal('walk'),target:z.string().max(120).refine(v=>v==='desk'||Object.hasOwn(AMENITIES,v)||/^object:(?:[a-f0-9]{24}|management):\d{1,2}$/.test(v)||/^company:[a-f0-9]{24}$/.test(v))}).strict();
const recreationSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('pool-shot'),revision,angle:z.number().finite().min(-Math.PI*2).max(Math.PI*2),power:z.number().min(50).max(500)}).strict(),
  z.object({kind:z.literal('pool-reset'),revision}).strict(),
  z.object({kind:z.literal('tv-power'),revision}).strict(),
  z.object({kind:z.literal('tv-reset'),revision}).strict(),
  z.object({kind:z.literal('tv-card'),revision,card:z.number().int().min(0).max(11)}).strict(),
  z.object({kind:z.literal('object-use'),revision,object:z.enum(['coffee','water','plant','projector','reception'])}).strict(),
]);
export async function GET(request:NextRequest) {
  const viewer=await requireCompanyViewer(request);
  if(viewer instanceof NextResponse)return viewer;
  try {
    const allowed=new Set((await listCompanyProfiles(viewer)).map(c=>c.id));
    const snapshot=visibleSnapshot(await organizationOffice(viewer),allowed);
    return noStoreJson({...snapshot,serverTime:Date.now()});
  } catch(error) {
    console.error('[office] shared scene unavailable',error instanceof Error?error.message:'Unknown');
    return noStoreJson({error:'Shared office is temporarily unavailable.'}, 503);
  }
}
export async function POST(request:NextRequest) {
  const viewer=await requireCompanyViewer(request);
  if(viewer instanceof NextResponse)return viewer;
  const body=await request.json().catch(()=>null);
  const walk=walkSchema.safeParse(body);
  if(walk.success){
    try{
      const snapshot=await visitOwnOfficeAvatar(viewer,walk.data.target as VisitTarget);
      const allowed=new Set((await listCompanyProfiles(viewer)).map(c=>c.id));
      return noStoreJson({...visibleSnapshot(snapshot,allowed),serverTime:Date.now()});
    }catch(error){return noStoreJson({error:error instanceof OfficeConflict?error.message:'Could not move your office character.'}, error instanceof OfficeConflict?409:503);}
  }
  const meeting=meetingSchema.safeParse(body);
  if(meeting.success){
    try{
      const {kind:_kind,...command}=meeting.data;
      const snapshot=await officeMeeting(viewer,command);
      const allowed=new Set((await listCompanyProfiles(viewer)).map(c=>c.id));
      return noStoreJson({...visibleSnapshot(snapshot,allowed),serverTime:Date.now()});
    }catch(error){return noStoreJson({error:error instanceof OfficeConflict?error.message:'Could not update the office meeting.'}, error instanceof OfficeConflict?409:503);}
  }
  const play=recreationSchema.safeParse(body);
  if(play.success){
    try{const snapshot=await organizationOffice(viewer,{recreation:play.data});const allowed=new Set((await listCompanyProfiles(viewer)).map(c=>c.id));return noStoreJson({...visibleSnapshot(snapshot,allowed),serverTime:Date.now()});}
    catch(error){return noStoreJson({error:error instanceof OfficeConflict?error.message:'Could not update the game.'}, error instanceof OfficeConflict?409:503);}
  }
  const parsed=commandSchema.safeParse(body);
  if(!parsed.success)return noStoreJson({error:'Invalid office visit.'}, 400);
  const {companyId,role,target,memberId}=parsed.data;
  if(!await getCompanyProfile(viewer,companyId))return noStoreJson({error:'Company not found.'}, 404);
  try {
    const snapshot=await organizationOffice(viewer,{personId:`${companyId}:${memberId??role}`,target:target as VisitTarget});
    const allowed=new Set((await listCompanyProfiles(viewer)).map(c=>c.id));
    return noStoreJson({...visibleSnapshot(snapshot,allowed),serverTime:Date.now()});
  } catch(error) {
    return noStoreJson({error:error instanceof OfficeConflict?error.message:'Could not save the shared office visit.'}, error instanceof OfficeConflict?409:503);
  }
}
