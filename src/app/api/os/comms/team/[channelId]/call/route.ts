import {NextRequest,NextResponse} from 'next/server';
import {Schema,model,models,type Model} from 'mongoose';
import {z} from 'zod';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {visible} from '@/lib/comms/teamChat';
import User from '@/lib/models/User';

interface Peer {scope:string;user:string;name:string;key:string;camera:boolean;expires:Date;offers:Record<string,RTCSessionDescriptionInit>}
const schema=new Schema<Peer>({scope:String,user:String,name:String,key:String,camera:Boolean,expires:Date,offers:Schema.Types.Mixed});
schema.index({scope:1,user:1},{unique:true});
schema.index({scope:1,key:1},{unique:true});
schema.index({expires:1},{expireAfterSeconds:0});
const Peers=(models.MeetingPeer as Model<Peer>)||model<Peer>('MeetingPeer',schema);
const input=z.object({
    key:z.string().uuid(),camera:z.boolean(),action:z.enum(['join','poll','leave','signal']),
    to:z.string().uuid().optional(),description:z.object({type:z.enum(['offer','answer']),sdp:z.string().max(64000)}).optional()
});
const reply=(data:object,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(req:NextRequest,{params}:{params:Promise<{channelId:string}>}){
    const viewer=await requireCompanyViewer(req);if(viewer instanceof NextResponse)return viewer;
    const room=await visible(viewer,(await params).channelId);
    if(!room||room.endedAt||room.kind!=='room'||room.dmKey)return reply({error:'Meeting unavailable.'},403);
    const parsed=input.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return reply({error:'Invalid call request.'},400);
    const {key,action,camera,to,description}=parsed.data;
    const scope=viewer.organizationId+'/'+String(room._id),user=viewer.userId;
    const current={scope,user,key};
    if(action==='leave'){await Peers.deleteOne(current);return reply({ok:true})}
    const now=new Date(),expires=new Date(+now+30000);
    if(action==='join'){
        const profile=await User.findById(user).select('name').lean();
        await Peers.findOneAndUpdate({scope,user},{$set:{key,camera,expires,name:profile?.name||'Teammate',offers:{}}},{upsert:true});
    }else{
        const active=await Peers.updateOne({...current,expires:{$gt:now}},{$set:{camera,expires}});
        if(!active.matchedCount)return reply({error:'Call expired or joined on another device.'},409);
    }
    if(action==='signal'){
        if(!description||!to||to===key)return reply({error:'Missing recipient.'},400);
        await Peers.updateOne({scope,key:to,expires:{$gt:now}},{$set:{['offers.'+key]:description}});
        return reply({ok:true});
    }
    const members=await Peers.find({scope,expires:{$gt:now}}).lean();
    const own=members.find(m=>m.user===user&&m.key===key);
    if(!own)return reply({error:'Call ended.'},409);
    const peers=members.filter(m=>m.user!==user).map(p=>({name:p.name,key:p.key,camera:p.camera,description:own.offers?.[p.key]}));
    const iceServers=action==='join'?JSON.parse(process.env.MEETING_ICE_SERVERS||'[{"urls":"stun:stun.l.google.com:19302"}]'):undefined;
    return reply({peers,iceServers});
}
