import {NextRequest,NextResponse} from 'next/server';
import {randomUUID} from 'node:crypto';
import mongoose from 'mongoose';
import {z} from 'zod';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {readConnectionCredential} from '@/lib/integrations/connections';
import {refreshGoogleAccessToken} from '@/lib/capabilities/adapters/google';
import {enforceRateLimit,rateLimitKey} from '@/lib/security/rateLimit';
import {openSecret,sealSecret} from '@/lib/security/secretBox';
import {connection} from '../connection';
import {execute,type RecordEntry,type Scope} from '../execute';
import { noStoreJson } from '@/lib/api/noStoreJson';

export const runtime='nodejs';
export const maxDuration=300;
const input=z.object({
    company:z.string().regex(/^[a-f0-9]{24}$/),network:z.string().regex(/^\d+$/),
    name:z.enum(['catalog','gam_write_plan','gam_write_revert','gam_write_apply','gam_write_log']),
    args:z.record(z.unknown()).default({}),
    scope:z.object({prefix:z.string().max(100).regex(/\S/),advertiser:z.string().regex(/^\d+$/),unit:z.string().regex(/^\d*$/)}).strict().optional()
}).strict();
const approval=z.object({plan_id:z.string().min(1),approval:z.string().uuid(),confirmed:z.literal(true)}).strict();
type Review={_id:string;tenant:string;revision:number;actor:string;created:Date;expires:Date;state:string;
    planId:string;sealed:string;receipt?:string;approved?:Date;ids?:string[];purgeAt?:Date};
type Snapshot={scope?:Scope;records:RecordEntry[];data:unknown};

export async function POST(req:NextRequest){
    const v=await requireCompanyViewer(req);
    if(v instanceof NextResponse)return v;
    if(v.role!=='Administrator')return noStoreJson({error:'Only organization administrators can review Google changes.'},403);
    if(req.headers.get('x-nucleas-gam')!=='review'||req.headers.get('sec-fetch-site')==='cross-site')return noStoreJson({error:'Open Ad Manager to review changes.'},403);
    const limited=enforceRateLimit({key:rateLimitKey(req,'gam-changes'),limit:15,windowMs:60000});
    if(limited)return limited;
    const parsed=input.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return noStoreJson({error:'Invalid change request.'},400);
    const {company,network,name,args}=parsed.data;
    const raw=JSON.stringify(args);
    if(raw.length>60000||/"(?:__proto__|constructor|prototype|__file)"\s*:/.test(raw)||
        ('network_code' in args&&args.network_code!==network)||
        [...raw.matchAll(/networks\/(\d+)/g)].some(m=>m[1]!==network))return noStoreJson({error:'Invalid fields or network mismatch.'},400);
    const pin=await connection(v,company);
    if(!pin||pin.network!==network)return noStoreJson({error:'Review the connected network.'},409);
    const request={company,network,name,args};
    if(name==='catalog'){
        const result=await execute(request,'',req.signal,{});
        return result.error?noStoreJson({error:result.error},503):noStoreJson({data:result.data});
    }
    const tenant=[v.organizationId,company,network,pin.linked._id].join('/');
    const revision=pin.linked.revision??0;
    const log=mongoose.connection.db!.collection<Review>('gamReviews');
    const purpose=(row:Review)=>'gam/'+tenant+'/'+row._id;
    const snapshot=(row:Review):Snapshot=>JSON.parse(openSecret(purpose(row),row.sealed));
    const receipt=(row:Review):Snapshot=>JSON.parse(openSecret(purpose(row)+'/receipt',row.receipt!));
    if(name==='gam_write_log'){
        const rows=await log.find({tenant,approved:{$exists:true}}).sort({approved:-1}).limit(50).toArray();
        return noStoreJson({data:{changes:rows.map(row=>({at:row.approved,actor:row.actor,plan:row.planId,state:row.state,
            items:row.receipt?receipt(row).records.map(({id,operation,entity})=>({id,operation,entity})):[]}))}});
    }
    let scope=parsed.data.scope;
    let records:RecordEntry[]=[];
    let claimed:Review|null=null;
    const apply=name==='gam_write_apply';
    const decision=approval.safeParse(args);
    if(apply&&(!decision.success||scope))return noStoreJson({error:'Confirm the exact preview first.'},400);
    if(name==='gam_write_revert'){
        const id=args.change_id;
        if(typeof id!=='string'||!/^chg_[a-z0-9]+$/.test(id))return noStoreJson({error:'Enter a change ID from history.'},400);
        const row=await log.findOne({tenant,ids:id});
        if(!row?.receipt)return noStoreJson({error:'Change unavailable for this connection.'},404);
        records=receipt(row).records;
        scope=snapshot(row).scope;
        request.args={change_id:id};
    }
    const credential=await readConnectionCredential(v.organizationId,pin.linked._id);
    if(!credential)return noStoreJson({error:'Reconnect Ad Manager in Connections.'},409);
    let token:string;
    try{token=await refreshGoogleAccessToken(credential,fetch);}
    catch{return noStoreJson({error:'Unable to refresh Google access. Check Connections.'},502);}
    if(apply&&decision.success){
        // Only the reviewer can consume this immutable preview, once across all app instances.
        claimed=await log.findOneAndUpdate({_id:decision.data.approval,tenant,revision,actor:v.userId,
            planId:decision.data.plan_id,state:'preview',expires:{$gt:new Date()}},
            {$set:{approved:new Date(),state:'Outcome unknown · check Google before retrying'},$unset:{purgeAt:''}},
            {returnDocument:'after',includeResultMetadata:false});
        if(!claimed)return noStoreJson({error:'Preview expired, changed or already used. Check history before preparing another.'},409);
        ({scope,records}=snapshot(claimed));
        request.args={plan_id:claimed.planId};
    }
    try{
        const result=await execute(request,token,req.signal,{scope,records,approvedPlan:claimed?.planId});
        const data=result.data as {planId?:string;expiresAt?:string;verified?:boolean;status?:string};
        if(claimed){
            const ids=result.records?.filter(r=>r.kind==='change').map(r=>r.id)??[];
            const state=result.error||!ids.length?'Unconfirmed · check Google':data.verified?'Verified':data.status||'Check readback';
            await log.updateOne({_id:claimed._id,tenant},{$set:{state,ids,receipt:sealSecret(purpose(claimed)+'/receipt',
                JSON.stringify({records:result.records??[],data:data??result.error}))}});
        }
        if(result.error)return noStoreJson({error:result.error+(claimed?' Check Google before retrying.':'')},result.denied?403:422);
        if(!claimed&&data.planId){
            const id=randomUUID(),expires=new Date(data.expiresAt!);
            if(!Number.isFinite(+expires)||!result.records?.some(r=>r.kind==='plan'&&r.id===data.planId&&r.networkCode===network))throw Error();
            const row:Review={_id:id,tenant,actor:v.userId,revision,created:new Date(),expires,purgeAt:expires,
                state:'preview',planId:data.planId,sealed:''};
            row.sealed=sealSecret(purpose(row),JSON.stringify({scope,records:result.records,data}));
            await log.createIndex({purgeAt:1},{expireAfterSeconds:0});
            await log.createIndex({tenant:1,approved:-1});
            await log.insertOne(row);
            return noStoreJson({data:{...data,approval:id}});
        }
        return noStoreJson({data});
    }catch{
        return noStoreJson({error:claimed?'Outcome unknown. Check Google before making another change.':'Unable to prepare a review. Nothing was applied.'},503);
    }
}
