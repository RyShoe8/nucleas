import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JWT} from 'google-auth-library';
import {run} from './bridge.mjs';
import desktop from '../../desktop/gam.cjs';

test('refuses cross-network, raw internal file markers and unreviewed changes',()=>{
  assert.throws(()=>desktop.validate('gam_get_order',{network_code:'72'}, {},'71'));
  assert.throws(()=>desktop.validate('gam_write_plan',{fields:{__file:'photo'}},{mode:{}},'71'));
  assert.throws(()=>desktop.validate('gam_write_apply',{plan_id:'other'},{mode:{},plan:'first'},'71'));
  assert.throws(()=>desktop.validate('gam_write_plan',{}, {},'71'));
});
test('actual MCP client and server with simulated GAM, review, cancellation, readback and undo',async()=>{
  Object.assign(process.env,{GOOGLE_SERVICE_ACCOUNT_EMAIL:'fixture',GOOGLE_PRIVATE_KEY:'test',GOOGLE_AD_MANAGER_NETWORK_CODE:'71',GAM_WRITE_ENABLED:'false',GAM_WRITE_LOG:'off',GAM_WRITE_NETWORKS:'71',GAM_WRITE_CONFIRM:'client',GAM_WRITE_AUDIT:''});
  JWT.prototype.authorize=async function(){this.credentials={expiry_date:Date.now()+3600000};return this.credentials;};
  JWT.prototype.getAccessToken=async()=>({token:'fixture'});
  let entity={name:'networks/71/companies/1',displayName:'First',type:'ADVERTISER'},writes=0;
  global.fetch=async(url,init)=>{
    const path=new URL(url).pathname;
    if(path==='/v1/networks/71')return Response.json({networkCode:'71',testNetwork:true});
    assert.equal(path,'/v1/networks/71/companies/1');
    if(init.method==='PATCH'){writes++;entity={...entity,...JSON.parse(init.body)};}
    return Response.json(entity);
  };
  const call=(name,args={},confirm=async()=>false)=>{
    process.env.GOOGLE_AD_MANAGER_NETWORK_CODE='71';
    return run({name,args,network:'71',test:true},confirm);
  };
  assert.equal((await call('catalog')).length,51);
  assert.equal((await call('gam_network_info')).network.isTestNetwork,true);
  await assert.rejects(call('gam_write_plan'));
  process.env.GAM_WRITE_ENABLED='true';
  const plan=await call('gam_write_plan',{entity:'company',operation:'update',id:'1',fields:{displayName:'Second'}});
  assert.ok(plan.planId);
  assert.equal(writes,0);
  const args={plan_id:plan.planId};
  await assert.rejects(call('gam_write_apply',args),/declin|confirm|cancel/i);
  assert.equal(writes,0);
  const receipt=await call('gam_write_apply',args,async message=>message.includes('Second'));
  assert.ok(receipt.changeId);
  assert.equal(writes,1);
  assert.equal(entity.displayName,'Second');
  const undo=await call('gam_write_revert',{change_id:receipt.changeId});
  assert.ok(undo.planId);
  assert.equal(writes,1);
});
