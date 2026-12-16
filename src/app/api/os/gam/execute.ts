import {Worker} from 'node:worker_threads';
import path from 'node:path';
export type RecordEntry={id:string;networkCode:string;kind:string;operation?:string;entity?:string};
export type Scope={prefix:string;advertiser:string;unit:string};
type Result={data?:unknown;error?:string;denied?:boolean;records?:RecordEntry[]};
export function execute(request:{company:string;network:string;name:string;args:Record<string,unknown>},token:string,signal:AbortSignal,
    changes?:{scope?:Scope;records?:RecordEntry[];approvedPlan?:string}):Promise<Result>{
    signal.throwIfAborted();
    const file=path.join(process.cwd(),'vendor/gam/runtime/dist/oauth-worker.mjs');
    // This is a prebuilt ESM entrypoint. Its catalog paths are relative to import.meta.url.
    const worker=Reflect.construct(Worker,[file,{workerData:{...request,token,records:changes?.records,approvedPlan:changes?.approvedPlan},execArgv:[],env:{
        GOOGLE_AD_MANAGER_NETWORK_CODE:request.network,GAM_WRITE_ENABLED:String(!!changes),GAM_WRITE_LOG:'off',
        GAM_WRITE_CONFIRM:'client',GAM_WRITE_NETWORKS:request.network,
        GAM_WRITE_ALLOW_PRODUCTION:'true',GAM_WRITE_SCOPE_PREFIX:changes?.scope?.prefix??'',
        GAM_WRITE_SCOPE_ADVERTISER:changes?.scope?.advertiser??'',GAM_WRITE_SCOPE_AD_UNIT:changes?.scope?.unit??'',GAM_MCP_LOG_LEVEL:'error',
    }}]) as Worker;
    return new Promise(resolve=>{
        const stop=()=>finish({error:changes?'Ad Manager was interrupted.':'The report was interrupted. Try a smaller date range.'});
        const timer=setTimeout(stop,270000);
        function finish(result:Result){
            clearTimeout(timer);
            signal.removeEventListener('abort',stop);
            worker.removeAllListeners('exit');
            void worker.terminate();
            resolve(result);
        }
        signal.addEventListener('abort',stop,{once:true});
        worker.once('message',finish);
        worker.once('error',()=>finish({error:'Ad Manager runtime unavailable.'}));
        worker.once('exit',stop);
    });
}
