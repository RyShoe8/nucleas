import {it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {TEAM,TEAM_ROLES} from '@/lib/companies/teamRoles';
import {POST} from './route';
const ask=vi.hoisted(()=>vi.fn(async (_options:{user:string;onFailure?:(failure:{model:string;reason:string})=>void}):Promise<{text:string;model:string}|null>=>({text:'0 expand',model:'fixture'})));
vi.mock('@/lib/companies/osRouteContext',()=>({requireCompanyViewer:async()=>({organizationId:'org',userId:'person'})}));
vi.mock('@/lib/companies/companyProfile',()=>({isCompanyManager:()=>true,getCompanyProfile:async(_:unknown,id:string)=>id==='a'.repeat(24)?{}:null}));
vi.mock('@/lib/companies/teammates',()=>({teammateNames:async()=>({})}));
vi.mock('@/lib/ai/engine/ask',()=>({askEngine:ask}));
vi.mock('@/lib/models/CompanyTeam',()=>({CompanyTeam:{find:()=>({select:()=>({lean:async()=>TEAM_ROLES.map((role,i)=>({role,active:true,_id:String(i).padStart(24,'0')}))})})}}));
function propose(index:number,company='a'.repeat(24),snapshot?:string,allowPaid=false){
    return POST(new NextRequest('https://localhost/api/os/operator',{method:'POST',body:JSON.stringify({
        company,snapshot,allowPaid,member:String(index).padStart(24,'0'),task:'Show filters',previous:[],
        controls:[{index:0,kind:'ComboBox',label:'Filter privateexample',ops:['expand'],x:20,y:20,w:150,h:44}]
    })}));
}
it('shares the constrained executor across all active roles and rejects out-of-scope requests before inference',async()=>{
    expect((await propose(0,'b'.repeat(24))).status).toBe(404);
    expect((await propose(99)).status).toBe(403);
    expect(ask).not.toHaveBeenCalled();
    for(const [index,role] of TEAM_ROLES.entries()){
        const count=ask.mock.calls.length;
        const response=await propose(index);
        if(!TEAM[role].active){
            expect(response.status).toBe(403);
            expect(ask).toHaveBeenCalledTimes(count);
            continue;
        }
        expect((await response.json()).proposal).toEqual({index:0,action:'expand'});
        const request=ask.mock.calls.at(-1)![0];
        expect(request).toMatchObject({level:'free',maxAttempts:1});
        expect(JSON.parse(request.user)).toMatchObject({role,process:TEAM[role].process});
        expect(request.user).not.toContain('privateexample');
    }
});
it('retries with another free model, then only uses paid help on opt-in and honors stop',async()=>{
    const fail=async(o:{onFailure?:(f:{model:string;reason:string})=>void})=>{o.onFailure?.({model:'first',reason:'empty'});return null;};
    ask.mockClear().mockImplementationOnce(fail).mockResolvedValueOnce(null);
    expect((await propose(0)).status).toBe(503);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][0]).toMatchObject({level:'free',operatorExclude:['first']});
    ask.mockClear().mockImplementationOnce(fail).mockResolvedValueOnce(null);
    expect((await propose(0,undefined,undefined,true)).status).toBe(200);
    expect(ask.mock.calls[2][0]).toMatchObject({level:'medium',need:'plan',maxAttempts:1});
    expect(ask.mock.calls[2][0]).not.toHaveProperty('images');
    ask.mockClear().mockResolvedValueOnce({model:'first',text:'stop'});
    await propose(0,undefined,undefined,true);
    expect(ask).toHaveBeenCalledTimes(1);
});
it('isolates approved vision routes and permits a single bounded gesture',async()=>{
    const snapshot='data:image/jpeg;base64,/9j/2Q==';
    try{
        vi.stubEnv('NUCLEAS_OPERATOR_VISION_PROFILES','');
        expect((await propose(0,undefined,snapshot)).status).toBe(409);
        vi.stubEnv('NUCLEAS_OPERATOR_VISION_PROFILES','approved');
        ask.mockClear().mockResolvedValueOnce(null).mockResolvedValueOnce(null);
        expect((await propose(0,undefined,snapshot,true)).status).toBe(503);
        expect(ask).toHaveBeenCalledTimes(2);
        for(const [options] of ask.mock.calls)expect(options).toMatchObject({level:'free',allowedProfiles:['approved']});
        for(const text of ['drag 10 20 30 40','click 1000 0','drag 1 2','click 1 2 then send','scrollDown 0 999']){
            ask.mockResolvedValueOnce({text,model:'fixture'});
            const data=await (await propose(0,undefined,snapshot)).json();
            expect(ask.mock.calls.at(-1)![0]).toMatchObject({images:[snapshot],allowedProfiles:['approved'],need:'vision',level:'free'});
            if(text==='drag 10 20 30 40')expect(data.gesture).toEqual({action:'drag',x:10,y:20,toX:30,toY:40});
            else if(text==='scrollDown 0 999')expect(data.gesture).toEqual({action:'scrollDown',x:0,y:999});
            else expect(data.gesture).toBeNull();
        }
    }finally{vi.unstubAllEnvs();}
});
