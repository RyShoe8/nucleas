import {it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {TEAM,TEAM_ROLES} from '@/lib/companies/teamRoles';
import {POST} from './route';
const ask=vi.hoisted(()=>vi.fn(async (_options:{user:string})=>({text:'0 expand',model:'fixture'})));
vi.mock('@/lib/companies/osRouteContext',()=>({requireCompanyViewer:async()=>({organizationId:'org',userId:'person'})}));
vi.mock('@/lib/companies/companyProfile',()=>({getCompanyProfile:async(_:unknown,id:string)=>id==='a'.repeat(24)?{}:null}));
vi.mock('@/lib/companies/teammates',()=>({teammateNames:async()=>({})}));
vi.mock('@/lib/ai/engine/ask',()=>({askEngine:ask}));
vi.mock('@/lib/models/CompanyTeam',()=>({CompanyTeam:{find:()=>({select:()=>({lean:async()=>TEAM_ROLES.map((role,i)=>({role,active:true,_id:String(i).padStart(24,'0')}))})})}}));
function propose(index:number,company='a'.repeat(24),snapshot?:string){
    return POST(new NextRequest('https://localhost/api/os/operator',{method:'POST',body:JSON.stringify({
        company,snapshot,member:String(index).padStart(24,'0'),task:'Show filters',previous:[],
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
it('isolates approved vision routes and permits a single bounded gesture',async()=>{
    const snapshot='data:image/jpeg;base64,/9j/2Q==';
    try{
        vi.stubEnv('NUCLEAS_OPERATOR_VISION_PROFILES','');
        expect((await propose(0,undefined,snapshot)).status).toBe(409);
        vi.stubEnv('NUCLEAS_OPERATOR_VISION_PROFILES','approved');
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
