import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {ElicitRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {createGamMcpServer} from 'google-ad-manager-mcp/src/mcp-factory.ts';

const prohibited=new Set(['gam_submit_feedback','gam_pql_query','gam_users','gam_teams']);
export async function run({name,args={},network,test},confirm){
    const server=createGamMcpServer();
    const client=new Client({name:'Nucleas',version:'1.0.0'},{capabilities:{elicitation:{form:{}}}});
    client.setRequestHandler(ElicitRequestSchema,async req=>{
        if(name!=='gam_write_apply'||!await confirm(req.params.message))return {action:'decline'};
        return {action:'accept',content:{confirm:true}};
    });
    const [a,b]=InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    try{
        const tools=(await client.listTools()).tools.filter(t=>!prohibited.has(t.name));
        if(name==='catalog')return tools.map(({name,description,inputSchema})=>({name,description,inputSchema}));
        if(!tools.some(t=>t.name===name))throw Error('This tool is unavailable in this connection.');
        const call=async(tool,params)=>{
            const reply=await client.callTool({name:tool,arguments:params},undefined,{timeout:300000});
            const text=reply.content[0].text;
            if(reply.isError)throw Error(text.slice(0,1600));
            return JSON.parse(text);
        };
        if(name.startsWith('gam_write_')){
            const info=await call('gam_network_info',{network_code:network});
            if(test==="detect")test=info.network.isTestNetwork===true;
            if(String(info.network.networkCode)!==network||info.network.isTestNetwork!==test)throw Error('Network type mismatch. Check write settings.');
            if(test){
                // Separate the verified test network from the production slot.
                process.env.GOOGLE_AD_MANAGER_NETWORK_CODE='0';
                process.env.GAM_TEST_NETWORK_CODE=network;
            }
        }
        if(args.network_code&&args.network_code!==network)throw Error('Wrong network.');
        return await call(name,name==='gam_write_plan'?{...args,network_code:network}:args);
    }finally{await client.close();await server.close();}
}
if(process.send)process.once('message',async request=>{
    try{
        const data=await run(request,message=>new Promise(resolve=>{
            process.once('message',answer=>resolve(answer===true));
            process.send({message});
        }));
        process.send({data},()=>process.exit(0));
    }catch(e){process.send({error:e.message},()=>process.exit(1));}
});
