import {NextRequest,NextResponse} from 'next/server';
import {execute} from '../execute';
import {z} from 'zod';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {isCompanyManager} from '@/lib/companies/companyProfile';
import {readConnectionCredential} from '@/lib/integrations/connections';
import {refreshGoogleAccessToken} from '@/lib/capabilities/adapters/google';
import {enforceRateLimit,rateLimitKey} from '@/lib/security/rateLimit';
import {connection} from '../connection';

export const runtime='nodejs';
export const maxDuration=300;
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const input=z.object({
    company:z.string().regex(/^[a-f0-9]{24}$/),network:z.string().regex(/^\d+$/),
    name:z.string().regex(/^(catalog|gam_[a-z_]+)$/).max(80),
    args:z.record(z.unknown()).default({})
}).strict();
const excluded=['gam_submit_feedback','gam_pql_query','gam_users','gam_teams'];
export async function POST(req:NextRequest){
    const v=await requireCompanyViewer(req);
    if(v instanceof NextResponse)return v;
    if(!isCompanyManager(v))return reply({error:'Manager access required.'},403);
    const limited=enforceRateLimit({key:rateLimitKey(req,'gam-read'),limit:20,windowMs:60000});
    if(limited)return limited;
    const parsed=input.safeParse(await req.json().catch(()=>null));
    if(!parsed.success)return reply({error:'Invalid tool request.'},400);
    const {company,network,name,args}=parsed.data;
    if(name.startsWith('gam_write_')||excluded.includes(name))return reply({error:'Not a reporting operation.'},403);
    const raw=JSON.stringify(args);
    if(raw.length>60000||/"(?:__proto__|constructor|prototype|__file)"\s*:/.test(raw)||
        ('network_code' in args&&args.network_code!==network)||
        [...raw.matchAll(/networks\/(\d+)/g)].some(m=>m[1]!==network))return reply({error:'Invalid arguments or network mismatch.'},400);
    const pin=await connection(v,company);
    if(!pin||pin.network!==network)return reply({error:'Review the selected Google Ad Manager network.'},409);
    let token='';
    if(name!=='catalog'){
        const credential=await readConnectionCredential(v.organizationId,pin.linked._id);
        if(!credential)return reply({error:'Reconnect Google Ad Manager in company Connections.'},409);
        try{token=await refreshGoogleAccessToken(credential,fetch);}
        catch(e){
            return reply({error:(e as {code?:string}).code==='needs_reauth'?'Google access expired. Reconnect Ad Manager in Connections.':'Unable to refresh Google access. Try again or check Connections.'},502);
        }
    }
    try{
        const result=await execute(parsed.data,token,req.signal);
        if(result.error)return reply({error:result.error,denied:result.denied},result.denied?403:422);
        return reply({data:result.data});
    }catch{return reply({error:'Ad Manager runtime unavailable.'},503);}
}
