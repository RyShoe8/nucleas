import {it,vi,expect} from 'vitest';
import {NextRequest} from 'next/server';
import {POST} from './route';

const fixture=vi.hoisted(()=>({
    userId:'reviewer',role:'Administrator',revision:1,execute:vi.fn(),
    log:{createIndex:vi.fn(),insertOne:vi.fn(),findOneAndUpdate:vi.fn(),updateOne:vi.fn()}
}));
vi.mock('mongoose',()=>({default:{connection:{db:{collection:()=>fixture.log}}}}));
vi.mock('server-only',()=>({}));
vi.mock('@/lib/companies/osRouteContext',()=>({requireCompanyViewer:async()=>({...fixture,organizationId:'org'})}));
vi.mock('../connection',()=>({connection:async()=>({network:'77',linked:{_id:'linked',revision:fixture.revision}})}));
vi.mock('../execute',()=>({execute:fixture.execute}));
vi.mock('@/lib/integrations/connections',()=>({readConnectionCredential:async()=>'fake'}));
vi.mock('@/lib/capabilities/adapters/google',()=>({refreshGoogleAccessToken:async()=>'fake-token'}));
vi.mock('@/lib/security/rateLimit',()=>({rateLimitKey:()=>'',enforceRateLimit:()=>null}));
const company='a'.repeat(24);
const send=(name:string,args:object,network='77')=>POST(new NextRequest('https://nucleas.app/api/os/gam/changes',{
    method:'POST',headers:{'X-Nucleas-Gam':'review'},body:JSON.stringify({company,network,name,args})}));
it('binds encrypted plans to the admin, network and connection revision, expiring and consuming them once',async()=>{
    vi.stubEnv('NUCLEAS_SECRETS_KEY','fixture-key');
    try{
        fixture.role='Manager';
        expect((await send('gam_write_plan',{})).status).toBe(403);
        fixture.role='Administrator';
        expect((await send('gam_write_plan',{fields:{__file:'unsafe'}})).status).toBe(400);
        expect((await send('gam_write_plan',{},'78')).status).toBe(409);
        const records=[{kind:'plan',networkCode:'77',id:'plan_one',draft:'private-draft'}];
        fixture.execute.mockResolvedValueOnce({data:{planId:'plan_one',expiresAt:new Date(Date.now()+60000).toISOString()},records});
        const {data}=await (await send('gam_write_plan',{})).json();
        const row=fixture.log.insertOne.mock.calls[0][0];
        expect(JSON.stringify(row)).not.toContain('private-draft');
        fixture.log.findOneAndUpdate.mockImplementation(({expires,...fields},update)=>{
            if(row.expires<=expires.$gt||Object.entries(fields).some(([k,v])=>row[k]!==v))return null;
            return Object.assign(row,update.$set);
        });
        const approval={confirmed:true,approval:data.approval,plan_id:data.planId};
        const apply=(extra={})=>send('gam_write_apply',{...approval,...extra});
        expect((await apply({confirmed:false})).status).toBe(400);
        expect((await apply({fields:{}})).status).toBe(400);
        expect((await apply({plan_id:'other'})).status).toBe(409);
        fixture.userId='other';
        expect((await apply()).status).toBe(409);
        fixture.userId='reviewer';
        fixture.revision=2;
        expect((await apply()).status).toBe(409);
        fixture.revision=1;
        const expires=row.expires;
        row.expires=new Date(0);
        expect((await apply()).status).toBe(409);
        row.expires=expires;
        fixture.execute.mockResolvedValueOnce({data:{verified:true},records:[{id:'chg_one',kind:'change'}]});
        expect((await Promise.all([apply(),apply()])).map(r=>r.status).sort()).toEqual([200,409]);
        expect(fixture.execute).toHaveBeenCalledTimes(2);
        expect(fixture.execute.mock.calls[1][3]).toMatchObject({records,approvedPlan:data.planId});
        expect(fixture.log.updateOne.mock.calls[0][1].$set).toMatchObject({ids:['chg_one'],state:'Verified'});
    }finally{vi.unstubAllEnvs();}
});
