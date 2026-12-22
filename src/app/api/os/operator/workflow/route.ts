import {NextRequest,NextResponse} from 'next/server';
import mongoose,{Schema,type Model} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {getCompanyProfile,isCompanyManager} from '@/lib/companies/companyProfile';
import {members} from '@/lib/operator/members';
import {viewKey,hash,goal,action,observation,allowed,verified,reached,compile,type Run,type Tool} from '@/lib/operator/workflow';
import { noStoreJson } from '@/lib/api/noStoreJson';
import { objectIdSchema } from '@nucleas/ai-contracts';

interface Entry { _id:string;scope:string;owner:string;open?:boolean;run:Run;tool?:Tool;approvedBy?:string;expires?:Date }
const schema=new Schema<Entry>({_id:String,scope:String,owner:String,open:Boolean,run:Schema.Types.Mixed,tool:Schema.Types.Mixed,approvedBy:String,expires:Date},{timestamps:true});
schema.index({scope:1,owner:1,updatedAt:-1});
schema.index({scope:1,owner:1},{unique:true,partialFilterExpression:{open:true}});
schema.index({expires:1},{expireAfterSeconds:0});
const Journal=(mongoose.models.OperatorJournal as Model<Entry>)||mongoose.model<Entry>('OperatorJournal',schema);
const id=z.string().uuid();
const objective=z.object({target:hash,state:goal});
const input=z.object({company:objectIdSchema,member:objectIdSchema,work:objectIdSchema.optional(),app:hash,cmd:z.discriminatedUnion('type',[
    z.object({type:z.literal('load')}),
    z.object({type:z.literal('start'),task:z.string().trim().min(1).max(500),objective,toolId:id.optional()}),
    z.object({type:z.literal('publish'),id,active:z.boolean()}),
    z.object({type:z.literal('build'),id,name:z.string().trim().min(3).max(64)}),
    z.object({type:z.literal('reserve'),id,revision:z.number().int(),before:observation,move:z.object({key:hash,kind:z.string().max(24),op:action})}),
    z.object({type:z.literal('observe'),id,revision:z.number().int(),after:observation}),
    z.object({type:z.literal('pause'),id,revision:z.number().int(),reason:z.enum(['No supported step','Approval declined','Tool no longer matches','Step limit reached','Control ambiguous or repeated','Inspection interrupted','User took control'])}),
    z.object({type:z.literal('abandon'),id,revision:z.number().int()})
])});
const conflict=()=>noStoreJson({error:'Checkpoint changed or unavailable. Reload before continuing.'},409);
export async function POST(req:NextRequest){
    const viewer=await requireCompanyViewer(req);
    if(viewer instanceof NextResponse)return viewer;
    if(process.env.NUCLEAS_OPERATOR_DISABLED==='1')return noStoreJson({error:'Operator disabled.'},403);
    const parsed=input.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return noStoreJson({error:'Invalid checkpoint. Refresh the selected window.'},400);
    const {company,member,app,work,cmd}=parsed.data;
    if(!await getCompanyProfile(viewer,company)||!(await members(viewer,company)).some(m=>m.id===member))
        return noStoreJson({error:'Employee unavailable.'},403);
    const scope=[viewer.organizationId,company,app].join('/');
    const owner=[viewer.userId,member,work||''].join('/');
    const manager=isCompanyManager(viewer);
    const expires=new Date(Date.now()+30*86400000);
    if(cmd.type==='load'){
        const entries=await Journal.find({scope,owner,'run.status':{$ne:'abandoned'}}).sort({open:-1,updatedAt:-1}).limit(3).lean();
        const tools=await Journal.find({scope,'tool.id':{$exists:true},...(manager?{}:{'tool.active':true})}).select('tool').sort({updatedAt:-1}).limit(100).lean();
        return noStoreJson({manager,runs:entries.map(e=>e.run),tools:tools.map(e=>e.tool)});
    }
    if(cmd.type==='publish'){
        if(!manager)return noStoreJson({error:'Manager approval required.'},403);
        const changed=await Journal.updateOne({scope,_id:'tool:'+cmd.id,'tool.id':cmd.id},{$set:{'tool.active':cmd.active,approvedBy:String(viewer.userId)}});
        return changed.matchedCount?noStoreJson({ok:true}):conflict();
    }
    if(cmd.type==='start'){
        if(cmd.toolId&&!await Journal.exists({scope,_id:'tool:'+cmd.toolId,'tool.active':true,'tool.objective':cmd.objective}))return conflict();
        const run:Run={id:randomUUID(),revision:0,trace:[],status:'active',task:cmd.task,objective:cmd.objective,toolId:cmd.toolId};
        try{await Journal.create({_id:run.id,scope,owner,run,expires,open:true});}
        catch(e){if((e as {code?:number}).code===11000)return conflict();throw e;}
        return noStoreJson({run});
    }
    const filter={scope,owner,_id:cmd.id};
    const entry=await Journal.findOne(filter).lean();
    if(!entry)return conflict();
    const run=entry.run;
    if(cmd.type==='build'){
        const steps=compile(run);
        if(!steps)return noStoreJson({error:'A continuous, verified sequence is required.'},409);
        const tool:Tool={id:run.id,objective:run.objective,name:cmd.name,active:false,steps,views:await Promise.all(run.trace.map(t=>viewKey(t.before)))};
        const built=await Journal.updateOne({_id:'tool:'+run.id},{$setOnInsert:{scope,owner:'tools',tool}},{upsert:true});
        return built.upsertedCount?noStoreJson({tool}):conflict();
    }
    if(run.revision!==cmd.revision||['complete','abandoned'].includes(run.status))return conflict();
    if(cmd.type==='reserve'){
        if(!allowed(run,cmd.before,cmd.move))return conflict();
        if(run.toolId){
            const source=await Journal.findOne({scope,_id:'tool:'+run.toolId,'tool.active':true}).select('tool').lean();
            const step=source?.tool?.steps[run.trace.length];
            if(source?.tool?.views&&source.tool.views[run.trace.length]!==await viewKey(cmd.before))return conflict();
            if(!step||step.key!==cmd.move.key||step.kind!==cmd.move.kind||step.op!==cmd.move.op)return conflict();
        }
        run.pending={move:cmd.move,before:cmd.before};
        run.status='active';
        delete run.reason;
    }else if(cmd.type==='observe'){
        if(run.pending){
            const evidence={...run.pending,after:cmd.after};
            if(verified(evidence)){
                run.trace.push(evidence);
                delete run.pending;
            }
        }
        run.status=run.pending?'paused':reached(cmd.after,run.objective)?'complete':'active';
        run.reason=run.pending?'Unconfirmed action. Check the window. This step will not be repeated.':undefined;
    }else if(cmd.type==='pause'){
        run.status='paused';
        run.reason=cmd.reason;
        if(cmd.reason==='Approval declined'||cmd.reason==='User took control')delete run.pending;
    }else run.status='abandoned';
    run.revision++;
    const saved=await Journal.updateOne({...filter,'run.revision':cmd.revision},{$set:{run,expires,open:['active','paused'].includes(run.status)}});
    return saved.matchedCount?noStoreJson({run}):conflict();
}
