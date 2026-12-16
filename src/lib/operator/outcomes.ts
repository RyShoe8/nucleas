import type {Types} from 'mongoose';
import {CapabilityInvocation} from '../models/Capability';
import {PublishDelivery} from '../models/Publishing';
import {VideoRender} from '../models/VideoStudio';
import {JobRun} from '../models/Job';

type Counts={_id:{method:string;status:string;evidence:boolean};count:number};
export type RouteSummary={method:string;attempts:number;verified:number;unconfirmed:number;blocked:number;awaiting:number;other:number;next:string};

// No payloads or personal messages. Group on the server so a long history
// doesn't turn into a large settings response.
export async function operatorOutcomes(organizationId:Types.ObjectId,since:Date,until:Date) {
    const range={$gte:since,$lte:until};
    const match={organizationId,createdAt:range};
    const group=(method:unknown,evidence:unknown)=>({$group:{_id:{method,status:'$status',evidence},count:{$sum:1}}});
    const [capabilities,delivery,media,research]=await Promise.all([
        CapabilityInvocation.aggregate<Counts>([{$match:match},group({$concat:['Integration · ','$method',' · ','$kind']},{$eq:['$status','verified']})]),
        PublishDelivery.aggregate<Counts>([{$match:match},group({$concat:['Publishing · ','$platform']},{$and:[{$eq:['$status','posted']},{$gt:[{$strLenCP:{$ifNull:['$postedUrl','']}},0]}]})]),
        VideoRender.aggregate<Counts>([{$match:match},group('Video · export',{$and:[{$eq:['$status','completed']},{$eq:[{$type:'$outputFileId'},'objectId']},{$eq:[{$type:'$technical'},'object']}]})]),
        JobRun.aggregate<Counts>([{$match:{organizationId,startedAt:range,dryRun:false,researchProgress:{$exists:true}}},group('Research · reviewed results',{$and:[{$eq:['$status','completed']},{$eq:['$review.verdict','pass']},{$gt:['$researchProgress.verified',0]},{$ne:['$outcomeKind','research_progress']}]})])
    ]);
    return summarizeRoutes([...capabilities,...delivery,...media,...research]);
}
export function summarizeRoutes(records:Counts[]){
    const groups=new Map<string,RouteSummary>();
    for(const {_id:{method,status,evidence},count} of records){
        if(!method)continue;
        const row=groups.get(method)??{method,attempts:0,verified:0,unconfirmed:0,blocked:0,awaiting:0,other:0,next:''};
        row.attempts+=count;
        if(evidence)row.verified+=count;
        else if(status==='uncertain')row.unconfirmed+=count;
        else if(['failed','needs_setup','needs_reauth','plan_limited'].includes(status))row.blocked+=count;
        else if(['ready','pending_approval','needs_review'].includes(status))row.awaiting+=count;
        else row.other+=count;
        groups.set(method,row);
    }
    return [...groups.values()].map(row=>({...row,next:row.unconfirmed?'Reconcile existing writes before retrying.':
        row.blocked?row.method.startsWith('Video')?'Check saved media and render diagnostics.':
        row.method.startsWith('Research')?'Check evidence gaps and the last usable source.':
        row.method.startsWith('Publishing')?'Check only failed destinations. Keep successful posts.':
        'Check connection and permission before switching tools.':
        row.awaiting?'Review the prepared work.':''})).sort((a,b)=>b.unconfirmed-a.unconfirmed||b.blocked-a.blocked);
}
