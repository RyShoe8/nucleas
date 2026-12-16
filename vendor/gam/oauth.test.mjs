import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {permit} from './oauth-policy.mjs';

test('only the selected network can receive the token; reporting and forecast calls stay available',()=>{
    const url='https://admanager.googleapis.com/v1/networks/';
    assert.ok(permit('77',url+'77/orders/8',{}));
    for(const tail of ['771/orders','78','77/../99','77%2f..%2f88','77/%2e%2e/88'])assert.equal(permit('77',url+tail,{}),false);
    for(const tail of ['77/reports','77/reports/1:run','77:runAvailabilityForecast','77:runTrafficData'])assert.ok(permit('77',url+tail,{method:'POST'}));
    for(const method of ['PATCH','DELETE','POST'])assert.equal(permit('77',url+'77/orders/8',{method}),false);
    assert.equal(permit('77','https://example.org/v1/networks/77',{}),false);
    const polling='https://admanager.googleapis.com/v1/operations/reports/runs/123';
    assert.equal(permit('77',polling,{}),false);
    assert.equal(permit('77',polling,{},new Set(['/v1/operations/reports/runs/123'])),true);
    const soap='https://ads.google.com/apis/ads/publisher/v202608/LineItemService';
    assert.equal(permit('77',soap,{method:'POST',body:'<ns1:networkCode>78</ns1:networkCode>'}),false);
    assert.equal(permit('77',soap,{method:'POST',body:'<ns1:networkCode>77</ns1:networkCode>'}),true);
});

function fixture(network,name){
    // Fake the Google boundary, retaining the bundled SDK, MCP auth adapter and network checks.
    const script=`
        const {workerData}=require('node:worker_threads');
        global.fetch=async(url,init)=>{
            if(init.headers.get('Authorization')!=='Bearer fixture-'+workerData.network||String(url)!=='https://admanager.googleapis.com/v1/networks/'+workerData.network||init.redirect!=='error')throw Error('Unexpected request');
            return Response.json({networkCode:workerData.network,displayName:'Publisher '+workerData.network});
        };
        import(${JSON.stringify(new URL('./runtime/dist/oauth-worker.mjs',import.meta.url).href)});
    `;
    const worker=new Worker(script,{eval:true,env:{GOOGLE_AD_MANAGER_NETWORK_CODE:network,GAM_WRITE_ENABLED:'false'},workerData:{network,name,args:{},token:'fixture-'+network}});
    return new Promise((resolve,reject)=>{
        worker.once('error',reject);
        worker.once('message',msg=>{void worker.terminate();resolve(msg);});
    });
}
test('parallel publishers use different OAuth credentials and writes never register',async()=>{
    const [one,two,catalog,write]=await Promise.all([fixture('77','gam_network_info'),fixture('99','gam_network_info'),fixture('77','catalog'),fixture('77','gam_write_apply')]);
    assert.equal(one.data.network.displayName,'Publisher 77');
    assert.equal(two.data.network.displayName,'Publisher 99');
    assert.equal(catalog.data.length,51);
    assert.ok(catalog.data.every(t=>!t.name.startsWith('gam_write')));
    assert.ok(write.error);
    assert.ok(!JSON.stringify([one,two]).includes('fixture-'));
});

function change(name,args={},records=[],approvedPlan,displayName='Demo First'){
    const script=`
        const {workerData}=require('node:worker_threads');
        let entity={name:'networks/71/companies/1',displayName:workerData.displayName,type:'ADVERTISER'};
        global.fetch=async(url,init)=>{
            const path=new URL(url).pathname;
            if(init.headers.get('Authorization')!=='Bearer fake-credential'||init.redirect!=='error')throw Error('Bad auth');
            if(path==='/v1/networks/71')return Response.json({networkCode:'71',testNetwork:false});
            if(path!=='/v1/networks/71/companies/1')throw Error('Unexpected request');
            if(init.method==='PATCH'){
                if(!workerData.approvedPlan)throw Error('Unexpected mutation');
                entity={...entity,...JSON.parse(init.body)};
            }
            return Response.json(entity);
        };
        import(${JSON.stringify(new URL('./runtime/dist/oauth-worker.mjs',import.meta.url).href)});
    `;
    const worker=new Worker(script,{eval:true,env:{GOOGLE_AD_MANAGER_NETWORK_CODE:'71',GAM_WRITE_ENABLED:'true',GAM_WRITE_LOG:'off',
        GAM_WRITE_NETWORKS:'71',GAM_WRITE_ALLOW_PRODUCTION:'true',GAM_WRITE_SCOPE_PREFIX:'Demo ',GAM_WRITE_SCOPE_ADVERTISER:'1'},
        workerData:{network:'71',name,args,token:'fake-credential',records,approvedPlan,displayName}});
    return new Promise((resolve,reject)=>{
        worker.once('error',reject);
        worker.once('message',msg=>{void worker.terminate();resolve(msg);});
    });
}
test('scoped production OAuth preview, independent approval worker, drift check, readback and undo',async()=>{
    const catalog=await change('catalog');
    assert.deepEqual(catalog.data.map(t=>t.name).sort(),['gam_write_plan','gam_write_revert']);
    const plan=await change('gam_write_plan',{entity:'company',operation:'update',id:'1',fields:{displayName:'Demo Second'}});
    assert.ok(plan.data?.planId,plan.error);
    const id=plan.data.planId;
    const apply=(approval,title)=>change('gam_write_apply',{plan_id:id},plan.records,approval,title);
    assert.ok((await apply('other')).error);
    assert.match((await apply(id,'Demo Changed')).error,/changed after/);
    const result=await apply(id);
    assert.equal(result.data?.verified,true,result.error||JSON.stringify(result.data));
    assert.equal(result.records[0].after.displayName,'Demo Second');
    const undo=await change('gam_write_revert',{change_id:result.data.changeId},result.records,undefined,'Demo Second');
    assert.ok(undo.data?.planId,undo.error);
    assert.match(JSON.stringify(undo.data.diff),/Demo First/);
    assert.ok(!JSON.stringify(result).includes('fake-credential'));
    const url='https://admanager.googleapis.com/v1/networks/';
    assert.equal(permit('71',url+'71/orders/1',{method:'PATCH'}),false);
    assert.equal(permit('71',url+'72/orders/1',{method:'PATCH'},new Set(),true),false);
});
