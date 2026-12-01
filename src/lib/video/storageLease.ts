import 'server-only';
import {randomUUID} from 'node:crypto';
import {VideoProject} from '@/lib/models/VideoStudio';
/** Serialize reference changes against byte deletion. Longer than either route's 300s hard limit. */
export async function videoStorageLease(projectId:unknown,organizationId:unknown,companyId:unknown){
  const token=randomUUID(),now=new Date();
  const scope={_id:projectId,organizationId,companyId};
  const lock=await VideoProject.updateOne({...scope,$or:[{storageLeaseUntil:{$exists:false}},{storageLeaseUntil:{$lt:now}}]},{$set:{storageLease:token,storageLeaseUntil:new Date(now.getTime()+10*60000)}});
  if(!lock.matchedCount)throw Error('Another save or storage cleanup is in progress. Try again shortly.');
  return async()=>{await VideoProject.updateOne({...scope,storageLease:token},{$unset:{storageLease:1,storageLeaseUntil:1}});};
}
