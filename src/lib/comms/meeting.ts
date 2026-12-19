import 'server-only';
import {Types} from 'mongoose';
import {z} from 'zod';
import {TeamChannel,TeamMessage} from '@/lib/models/TeamChat';
import {CompanyPlan} from '@/lib/models/CompanyPlan';
import {getCompanyProfile,loadCompanyViewer,type CompanyViewer} from '@/lib/companies/companyProfile';
import {availableReviewers,companyAssignments} from '@/lib/companies/teamAssignments';
import {TEAM,TEAM_ROLES,type TeamRole} from '@/lib/companies/teamRoles';
import {teammateNames} from '@/lib/companies/teammates';
import {signalChange} from '@/lib/redis/changes';
import {people,visible,type ChannelRow} from './teamChat';
import {roomRoles} from './teamChatRules';

export interface Seat {id:string;role:TeamRole;name:string;specialty:string}
export async function meetingRoster(v:CompanyViewer,c:ChannelRow){
    const company=c.companyId?String(c.companyId):null;
    const names=await teammateNames(v.organizationId);
    let available:Seat[]=TEAM_ROLES.filter(r=>TEAM[r].active).map(role=>({role,id:role,name:names[role]||TEAM[role].name,specialty:TEAM[role].name}));
    if(company){
        const members=await companyAssignments(v.organizationId,[company]);
        available=members.flatMap(p=>p.active&&p.id?[{id:p.id,role:p.role,name:p.displayName,specialty:p.specialty||TEAM[p.role].name}]:[]);
    }
    const selected=c.virtualIds??roomRoles(c).map(role=>available.find(p=>p.role===role)?.id);
    return {available,seats:available.filter(m=>selected.includes(m.id))};
}
export async function meetingState(v:CompanyViewer,c:ChannelRow){
    const [roster,users,company]=await Promise.all([meetingRoster(v,c),people(v),c.companyId?getCompanyProfile(v,String(c.companyId)):null]);
    const allowed=company?(await availableReviewers(v.organizationId,company)).map(p=>p.userId):null;
    return {
        ...roster,people:users.filter(p=>!allowed||allowed.includes(p.id)||p.id===v.userId||p.id===String(v.organizationId)||p.id===String(c.createdByUserId)),
        invited:[...new Set([String(c.createdByUserId),...c.memberUserIds.map(String),...(c.invitedIds??[]).map(String)])],
        host:String(c.createdByUserId)===v.userId,private:c.memberUserIds.length>0,
        agenda:c.agenda||c.name,ended:Boolean(c.endedAt),company:company?.name,companyId:c.companyId?String(c.companyId):undefined,
        plan:c.planText??'',revision:c.planRevision??0,status:c.planStatus??'draft',suggestion:c.planSuggestion??''
    };
}
const change=z.discriminatedUnion('action',[
    z.object({action:z.literal('invite'),kind:z.enum(['person','virtual']),id:z.string().min(1).max(40)}),
    z.object({action:z.literal('plan'),revision:z.number().int().min(0),decision:z.enum(['save','approve','reject','dismiss']),text:z.string().max(40000)})
]);
export async function roomChange(v:CompanyViewer,id:string,input:unknown){
    const c=await visible(v,id);
    if(!c||c.kind!=='room'||c.dmKey||c.endedAt)throw Error('Meeting unavailable or closed.');
    const parsed=change.safeParse(input);
    if(!parsed.success)throw Error('Check the participant or plan. Plans can contain up to 40,000 characters.');
    const body=parsed.data;
    const filter={organizationId:v.organizationId,_id:c._id,endedAt:null};
    const state=await meetingState(v,c);
    if(body.action==='invite'){
        if(!state.host&&state.private)throw Error('Only the host can invite people into a private meeting.');
        if(body.kind==='person'){
            const user=state.people.find(p=>p.id===body.id);
            if(!user)throw Error('That person does not have access.');
            if(c.companyId){
                const invited=await loadCompanyViewer(user.id);
                if(!invited||String(invited.organizationId)!==String(v.organizationId)||!await getCompanyProfile(invited,String(c.companyId)))throw Error('Company access required.');
            }
            const who=new Types.ObjectId(user.id);
            await TeamChannel.updateOne(filter,{$addToSet:{invitedIds:who,...(state.private?{memberUserIds:who}:{})},$set:{lastMessageAt:new Date()}});
        }else{
            const seat=state.available.find(p=>p.id===body.id);
            if(!seat)throw Error('Choose an active teammate.');
            await TeamChannel.updateOne(filter,{$addToSet:{virtualIds:{$each:[...state.seats.map(p=>p.id),seat.id]},teammateRoles:{$each:[...roomRoles(c),seat.role]}},$set:{teammateRole:c.teammateRole||seat.role}});
        }
    }else{
        const decision=body.decision;
        if(!state.host&&['approve','reject'].includes(decision))throw Error('Only the host can decide the plan.');
        if(state.status==='approved'||body.revision!==state.revision)throw Error('The plan changed. Review the latest saved version.');
        const text=body.text.trim();
        if(!text&&decision!=='dismiss')throw Error('Add a plan before saving.');
        const status=decision==='approve'?'approved':decision==='reject'?'rejected':'draft';
        const update=async(session?:import('mongoose').ClientSession)=>{
            const changed=await TeamChannel.updateOne({...filter,...(body.revision?{planRevision:body.revision}:{$or:[{planRevision:0},{planRevision:{$exists:false}}]})},
                {$inc:{planRevision:1},$unset:{planSuggestion:1},$set:{lastMessageAt:new Date(),...(decision==='dismiss'?{}:{planStatus:status,planText:decision==='reject'?'':text})}},{session});
            if(!changed.modifiedCount)throw Error('The plan changed. Refresh before saving.');
            if(decision==='approve'&&c.companyId){
                await CompanyPlan.create([{organizationId:v.organizationId,companyId:c.companyId,userId:v.userId,topic:state.agenda,sessionId:String(c._id),plan:text,
                    participants:[...state.seats.map(m=>m.name),...state.people.filter(p=>state.invited.includes(p.id)).map(p=>p.name)]}],{session});
            }
            if(decision==='approve'||decision==='reject')await TeamMessage.create([{channelId:c._id,organizationId:v.organizationId,authorUserId:v.userId,text:decision==='approve'?'Approved the meeting plan.':'Rejected the meeting plan.'}],{session});
        };
        if(decision==='approve'||decision==='reject')await TeamChannel.db.transaction(session=>update(session));
        else await update();
    }
    await signalChange(String(v.organizationId));
}
