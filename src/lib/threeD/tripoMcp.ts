import 'server-only';
import {z} from 'zod';
import {tripoAccessToken} from './tripoOAuth';
import {ThreeDAccount} from '@/lib/models/ThreeDAccount';
import type {CompanyViewer} from '@/lib/companies/companyProfile';
const endpoint='https://msapi.tripo3d.ai/mcp';
const version='2025-03-26';
/** Discovery only. No arbitrary tools/call endpoint is exposed to the browser or models. */
export async function discoverTripo(viewer:CompanyViewer){
    const token=await tripoAccessToken(viewer);let session:string|undefined,counter=0,protocol=version;
    async function rpc(method:string,params:unknown,notification=false){
        const id=++counter;
        const response=await fetch(endpoint,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':protocol,...(session?{'Mcp-Session-Id':session}:{})},body:JSON.stringify({jsonrpc:'2.0',...(!notification?{id}:{}),method,params})});
        if(!response.ok){await response.body?.cancel();throw Error(`Tripo discovery returned HTTP ${response.status}. No generation was requested.`);}
        const nextSession=response.headers.get('mcp-session-id');if(nextSession)session=z.string().min(1).max(1000).regex(/^[\x21-\x7e]+$/).parse(nextSession);
        if(notification){await response.body?.cancel();return undefined;}
        const reader=response.body?.getReader();if(!reader)throw Error('Empty MCP response.');
        let text='',bytes=0;const decoder=new TextDecoder();const sse=response.headers.get('content-type')?.includes('text/event-stream');
        try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>2*1024*1024)throw Error('MCP discovery response exceeds the limit.');text+=decoder.decode(value,{stream:true});
            if(sse){const events=text.split(/\r?\n\r?\n/);text=events.pop()??'';for(const event of events){const data=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!data)continue;const message=JSON.parse(data);if(message.id===id){if(message.error)throw Error('Tripo could not complete discovery.');return message.result;}}}
        }
        if(sse)throw Error('MCP stream ended without a matching response.');
        const message=JSON.parse(text);if(message.id!==id||message.error)throw Error('Invalid MCP discovery response.');return message.result;
        }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    }
    try{
        const initialized=z.object({protocolVersion:z.string()}).parse(await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'nucleas-three-d',version:'1.0.0'}}));
        if(!['2024-11-05','2025-03-26','2025-06-18'].includes(initialized.protocolVersion))throw Error('Tripo negotiated an unsupported MCP version.');protocol=initialized.protocolVersion;
        await rpc('notifications/initialized',{},true);
        const names:string[]=[];let cursor:string|undefined;
        for(let page=0;page<10;page++){
            const list=z.object({tools:z.array(z.object({name:z.string().min(1).max(200),inputSchema:z.record(z.unknown())})).max(500),nextCursor:z.string().max(2000).optional()}).parse(await rpc('tools/list',cursor?{cursor}:{}));
            names.push(...list.tools.map(t=>t.name));cursor=list.nextCursor;if(!cursor)break;
        }
        if(cursor)throw Error('Tripo discovery pagination exceeded the supported limit.');
        await ThreeDAccount.updateOne({organizationId:viewer.organizationId,userId:viewer.userId,provider:'tripo'},{$set:{toolNames:[...new Set(names)],toolsCheckedAt:new Date()}});
        return {tools:[...new Set(names)],freeCapacity:'unverified',generationEnabled:false};
    }finally{
        if(session)await fetch(endpoint,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:`Bearer ${token}`,'Mcp-Session-Id':session,'MCP-Protocol-Version':protocol}}).then(r=>r.body?.cancel()).catch(()=>{});
    }
}
