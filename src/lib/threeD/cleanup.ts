import 'server-only';
import {ThreeDProject,ThreeDFile} from '@/lib/models/ThreeDProject';
import {openCreativeStorage} from '@/lib/storage/roglyCreative';

/** Only abandoned uploads. Completed versions (including approved sources) are never aged out. */
export async function cleanupThreeDStorage(now=new Date()){
    const summary={deleted:0,recovered:0,failed:0};
    const cutoff=new Date(now.getTime()-86400000);
    const candidates=await ThreeDFile.find({state:{$in:['pending','verifying','deleting']},expiresAt:{$lt:cutoff},updatedAt:{$lt:cutoff}}).sort({updatedAt:1}).limit(30).lean();
    for(const row of candidates){
        let client;
        try{
            const scope={_id:row._id,organizationId:row.organizationId,companyId:row.companyId};
            const claimed=await ThreeDFile.updateOne({...scope,state:row.state,updatedAt:row.updatedAt},{$set:{state:'deleting'}});if(!claimed.matchedCount)continue;
            // A crash after the project CAS but before file completion must preserve that source.
            if(await ThreeDProject.exists({organizationId:row.organizationId,companyId:row.companyId,sourceId:row._id})){
                await ThreeDFile.updateOne({...scope,state:'deleting'},{$set:{state:'complete'},$unset:{lease:1,expiresAt:1}});summary.recovered++;continue;
            }
            client=await openCreativeStorage(row.organizationId);if(!client)throw Error('Creative storage unavailable.');
            const input={companyId:String(row.companyId),assetId:String(row._id),kind:'three-d',extension:'glb'};
            // Also removes a source promoted before an optimistic save conflict.
            await client.request('remove-three-d',input);await client.request('remove-staging',input);
            await ThreeDFile.updateOne({...scope,state:'deleting'},{$set:{state:'deleted'},$unset:{lease:1,expiresAt:1}});summary.deleted++;
        }catch{summary.failed++;}finally{client?.destroy();}
    }
    return summary;
}
