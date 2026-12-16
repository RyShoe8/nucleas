// One MCP instance per request. No ambient credentials or shared network caches.
import {parentPort,workerData} from 'node:worker_threads';
import {append,readAll} from 'google-ad-manager-mcp/src/write/store.ts';
import {run} from './bridge.mjs';
import {permit} from './oauth-policy.mjs';

const {network,name,args,token}=workerData;
const {records=[],approvedPlan}=workerData;
const changes=process.env.GAM_WRITE_ENABLED==='true'&&process.env.GAM_WRITE_LOG==='off';
let confirmed=false;
const send=globalThis.fetch;
const operations=new Set();
globalThis.fetch=async(input,init={})=>{
    if(!token||!permit(network,input,init,operations,confirmed))throw Error('Operation outside the connected Ad Manager network.');
    const headers=new Headers(init.headers);
    headers.set('Authorization','Bearer '+token);
    const response=await send(input,{...init,headers,redirect:'error'});
    if(response.ok&&init.method==='POST'&&(confirmed||new URL(input).pathname.endsWith(':run'))&&response.headers.get('content-type')?.includes('json')){
        const op=await response.clone().json().catch(()=>null);
        if(/^operations\/reports\/runs\/[a-zA-Z0-9_-]+$/.test(op?.name))operations.add('/v1/'+op.name);
    }
    return response;
};
try{
    if(name.startsWith('gam_write_')&&!changes)throw Error('Reviewed changes are disabled.');
    if(changes){
        for(const record of records){
            if(record.networkCode!==network)throw Error('Plan network mismatch.');
            append(record);
        }
    }
    let data=await run({network,name,args,test:'detect'},async()=>{
        if(!changes||confirmed||!approvedPlan||args.plan_id!==approvedPlan)return false;
        confirmed=true;
        return true;
    });
    if(changes&&name==='catalog')data=data.filter(t=>['gam_write_plan','gam_write_revert'].includes(t.name));
    if(changes&&data.planId)delete data.next;
    if(changes&&data.changeId)delete data.writeLog;
    const result={data,...(changes?{records:readAll().slice(records.length)}:{})};
    const json=JSON.stringify(result);
    if(json.length>2000000)throw Error('Result too large. Narrow the dates or reduce the row limit.');
    if(token&&json.includes(token))throw Error('Unsafe response.');
    parentPort.postMessage(result);
}catch(e){
    const msg=String(e.message);
    const denied=/PERMISSION_DENIED|insufficient authentication scopes|not authorized|access denied|AUTHENTICATION_ERROR|unauthenticated|\b40[13]\b/i.test(msg);
    parentPort.postMessage({error:denied?'Google declined this operation. Check GAM permissions and the Google connection.':(token&&msg.includes(token)?'GAM request failed.':msg.slice(0,900)),denied});
}
