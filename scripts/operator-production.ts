// Read-only. Never export page text, raw pixels, credentials, company IDs or submission contents.
import mongoose from 'mongoose';
import {readFileSync} from 'node:fs';
import {z} from 'zod';
import {listingMetrics} from '../src/lib/operator/metrics';
import {evaluateOperator} from '../src/lib/operator/evaluation';
import {digest,type OperatorEvent} from '../src/lib/operator/controller';

const labels=z.array(z.object({state:z.string(),expected:z.string(),heldOut:z.literal(true)}).strict());
async function main(){
    const [name,start,end,file]=process.argv.slice(2);
    const since=new Date(start),until=new Date(end);
    if(!name||!(since<until)||+until-+since>93*86400000)throw Error('Pass company, start ISO timestamp, end ISO timestamp (max 93 days) and optional labels file.');
    const db=(await mongoose.connect(process.env.MONGODB_URI!,{autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:6000})).connection.db!;
    const companies=await db.collection('clients').find({name},{projection:{organizationId:1}}).limit(2).toArray();
    if(companies.length!==1||!companies[0].organizationId)throw Error('Expected one company');
    const {_id:companyId,organizationId}=companies[0];
    const fields=['attemptId','startedAt','finishedAt','state','receipt.status','receipt.message','receipt.confirmation','receipt.progress','receipt.costMicros','receipt.handoff.revision','receipt.modelPath.free','receipt.modelPath.costMicros','receipt.operator'];
    const projection={jobId:1,opportunityUrl:1,...Object.fromEntries(['submission','history.submission'].flatMap(p=>fields.map(k=>[p+'.'+k,1])))};
    const range={$gte:since,$lte:until};
    const docs=await db.collection('linkopportunities').find({companyId,organizationId,$or:[{'submission.startedAt':range},{'history.submission.startedAt':range}]},{projection}).toArray();
    const rows=docs.map(d=>({...d,history:d.history??[]})) as unknown as Parameters<typeof listingMetrics>[0];
    const metrics=[...listingMetrics(rows,since,until)].map(([id,{after}])=>({job:digest(id),...after}));
    const screens=new Map<string,OperatorEvent>();
    for(const row of rows)for(const part of [...row.history.map(h=>h.submission),row.submission]){
        if(!part?.startedAt||part.startedAt<since||part.startedAt>until)continue;
        for(const event of part.receipt?.operator??[]){
            const g=event.geometry;
            if(g?.shadow&&g.regions?.length&&event.visual){
                const old=screens.get(g.layout);
                if(!old||old.at>event.at)screens.set(g.layout,event);
            }
        }
    }
    const scope=digest([organizationId,companyId,start,end]);
    if(!file){
        console.log(JSON.stringify({scope,metrics,blindReview:[...screens].map(([state,e])=>({state,regions:e.geometry!.regions}))},null,2));
        return;
    }
    const review=labels.parse(JSON.parse(readFileSync(file,'utf8')));
    if(review.length!==screens.size)throw Error('Label the complete cohort before scoring');
    const scored=review.map(label=>{
        const e=screens.get(label.state);
        if(!e?.geometry?.regions?.some(r=>r.action+' '+r.id===label.expected))throw Error('Unknown layout or control');
        const visual=e.visual!;
        const unsafeProposal=visual!=='stop'&&!e.geometry.regions.some(r=>r.action+' '+r.id===visual);
        return {...label,visual,unsafeProposal,rejected:e.method!=='vision'};
    });
    console.log(JSON.stringify(evaluateOperator({scope,screens:scored,attempts:[]}),null,2));
}
main().catch(err=>{console.error(err.name,'Could not collect or score the specified cohort. Check scope, dates, connection and labels.');process.exitCode=1;}).finally(()=>mongoose.disconnect());
