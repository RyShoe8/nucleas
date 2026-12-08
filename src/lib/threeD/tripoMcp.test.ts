import {it,expect,vi,afterEach} from 'vitest';
import {Types} from 'mongoose';
const mocks=vi.hoisted(()=>({token:vi.fn(async()=>'synthetic-token'),update:vi.fn()}));
vi.mock('./tripoOAuth',()=>({tripoAccessToken:mocks.token}));
vi.mock('@/lib/models/ThreeDAccount',()=>({ThreeDAccount:{updateOne:mocks.update}}));
import {discoverTripo} from './tripoMcp';
const viewer={organizationId:new Types.ObjectId(),userId:'a'.repeat(24),employeeId:null,role:'Administrator' as const};
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks();});
it.each([false,true])('discovers tools without any billable tool call (SSE %s)',async sse=>{
    const methods:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(_url:string,options:RequestInit)=>{
        if(options.method==='DELETE')return new Response(null,{status:204});
        const message=JSON.parse(String(options.body));methods.push(message.method);
        if(message.method==='notifications/initialized')return new Response(null,{status:202});
        const result=message.method==='initialize'?{protocolVersion:'2025-03-26'}:{tools:[{name:'tripo_image_to_model',inputSchema:{type:'object'}}]};
        const body=JSON.stringify({jsonrpc:'2.0',id:message.id,result});
        return new Response(sse?`event: message\ndata: ${body}\n\n`:body,{headers:{'content-type':sse?'text/event-stream':'application/json','mcp-session-id':'test-session'}});
    }));
    expect(await discoverTripo(viewer)).toMatchObject({generationEnabled:false,freeCapacity:'unverified',tools:['tripo_image_to_model']});
    expect(methods).toEqual(['initialize','notifications/initialized','tools/list']);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({userId:viewer.userId,organizationId:viewer.organizationId});
});
it('does not turn an authorization failure into paid fallback',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('secret provider detail',{status:401})));
    await expect(discoverTripo(viewer)).rejects.toThrow('HTTP 401');expect(mocks.update).not.toHaveBeenCalled();
});
