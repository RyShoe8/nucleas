const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createOperator}=require('./operator.cjs');

function fixture(allow=true){
  const calls=[],sender=new EventEmitter();
  let clock=0;
  const run=async req=>{
    calls.push(req);
    if(req.mode==='list')return [{pid:19,key:'key',name:'Test'}];
    if(req.mode==='preview')return {image:'approved',key:'snapshot'};
    if(req.mode==='inspect')return {layout:String(calls.filter(c=>c.mode==='act').length),controls:[{id:'a',ops:['expand','invoke']}]};
    return {applied:true};
  };
  const request=createOperator({choose:(_,list)=>list[0],confirmNavigation:async()=>allow,run,clock:()=>clock});
  return {sender,request,calls,tick:n=>clock+=n};
}
test('never accepts a target supplied by the page, another window, or an old observation',async()=>{
  const {sender,request,calls}=fixture();
  const frame=await request(sender,{mode:'pick'});
  const action={mode:'act',layout:frame.layout,id:'a',action:'invoke',pid:666};
  await assert.rejects(request(new EventEmitter(),action));
  await assert.rejects(request(sender,{...action,id:'other'}));
  await request(sender,action);
  assert.equal(calls.find(r=>r.mode==='act').pid,19);
  await assert.rejects(request(sender,action));
  sender.emit('did-start-navigation');
  await assert.rejects(request(sender,{mode:'inspect'}));
});
test('navigation cannot press, exceed three steps or continue after cancellation',async()=>{
  const {sender,request}=fixture();
  let frame=await request(sender,{mode:'pick'});
  const act=(action='expand')=>request(sender,{mode:'act',id:'a',layout:frame.layout,navigate:true,action});
  await assert.rejects(act());
  await request(sender,{mode:'navigate'});
  await assert.rejects(act('invoke'));
  for(let i=0;i<3;i++)frame=await act();
  await assert.rejects(act());
  await request(sender,{mode:'stop'});
  await assert.rejects(act());
});
test('visual actions are single use and cannot change window, replay or smuggle in a command',async()=>{
  const {sender,request,calls,tick}=fixture();
  await request(sender,{mode:'pick'});
  const preview=()=>request(sender,{mode:'preview'});
  const point={mode:'point',action:'click',pid:666,layout:'fake',x:250,y:40};
  await assert.rejects(request(sender,point));
  assert.deepEqual(await preview(),{image:'approved'});
  assert.equal((await request(sender,point)).dispatched,true);
  assert.deepEqual(calls.at(-1),{mode:'point',pid:19,window:'key',layout:'snapshot',action:'click',x:250,y:40,toX:0,toY:0});
  await assert.rejects(request(sender,point));
  for(const patch of [{action:'drag'},{action:'type'},{x:1000},{x:-1},{y:1.2}]){
    await preview();await assert.rejects(request(sender,{...point,...patch}));
  }
  await preview();tick(90001);await assert.rejects(request(sender,point));
  await preview();await request(sender,{mode:'inspect'});await assert.rejects(request(sender,point));
  assert.equal(calls.filter(c=>c.mode==='point').length,1);
});
test('cancelled and expired approvals do not authorize navigation',async()=>{
  for(const allow of [true,false]){
    const {sender,request,tick}=fixture(allow);
    const frame=await request(sender,{mode:'pick'});
    await request(sender,{mode:'navigate'});
    if(allow)tick(60001);
    await assert.rejects(request(sender,{mode:'act',id:'a',layout:frame.layout,navigate:true,action:'expand'}));
  }
});

test('reserves a target across windows until release',async()=>{
  const {sender,request}=fixture();
  const other=new EventEmitter();
  await request(sender,{mode:'pick'});
  await assert.rejects(request(other,{mode:'pick'}),/Another employee/);
  await request(sender,{mode:'stop'});
  assert.ok((await request(other,{mode:'pick'})).controls.length);
});
