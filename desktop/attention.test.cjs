const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const timers=new Map(),opened=[],requests=[],notices=[];let timerId=0;const live={restart(){this.restarts=(this.restarts||0)+1;},stop(){this.stopped=true;}};
 const item=(id,extra={})=>({id,title:'Review result',companyName:'PlayBound',moduleId:'team',payload:{companyId:'c',runId:'1'},...extra});
 let data={userId:'user',items:[item('run:1')]},reply={ok:true,status:200};
 const profile={cookies:new EventEmitter(),fetch:async(url,options)=>{requests.push({url,options});return{...reply,json:async()=>data};}};
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'attention.cjs'),'utf8'),{module,AbortController,console,
  setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id),
  require:name=>name==='./live-changes.cjs'?{startLiveChanges:options=>{live.changed=options.changed;return live;}}:require(name),
 });
 const app=module.exports.startAttention({profile,notify:(items,sound)=>notices.push({ids:Array.from(items,i=>i.id),sound}),catalog:[{id:'team'}],openModule:value=>opened.push(value),changed(){}});
 const fire=ms=>{for(const [id,t]of [...timers])if(t.ms===ms){timers.delete(id);t.fn();}};
 return{app,item,profile,requests,opened,notices,fire,data:next=>{data=next;},reply:next=>{reply=next;},timers,live};
}
test('the badge reads the saved session, and a notification opens only a request that is still waiting',async()=>{
 const f=fixture();await flush();
 assert.equal(f.app.snapshot().count,1);assert.equal(f.requests[0].url,'https://nucleas.app/api/os/attention');
 assert.throws(()=>f.app.open('not-current'),/no longer waiting/);
 f.app.open('run:1');assert.equal(f.opened[0].payload.runId,'1');
 f.data({userId:'user',items:[f.item('run:2',{moduleId:'unknown'})]});f.live.changed();await flush();
 assert.equal(f.app.snapshot().count,0,'a request this version cannot open is left out');
 f.app.stop();assert.equal(f.timers.size,0);
});
test('resolved work disappears, repeated polls announce once, and sign-out clears data',async()=>{
 const f=fixture();await flush();f.fire(60000);await flush();assert.equal(f.notices.length,1);
 f.data({userId:'user',items:[]});f.fire(60000);await flush();assert.equal(f.app.snapshot().count,0);
 f.data({userId:'user',items:[f.item('run:1')]});f.live.changed();await flush();assert.equal(f.app.snapshot().count,1);
 f.reply({ok:false,status:401});f.live.changed();await flush();
 assert.equal(f.app.snapshot().count,0);assert.match(f.app.snapshot().error,/Sign in/);
 f.app.stop();assert.equal(f.profile.cookies.listenerCount('changed'),0);
});
test('going offline keeps the last requests on the badge',async()=>{
 const f=fixture();await flush();f.reply({ok:false,status:503});f.live.changed();await flush();
 assert.equal(f.app.snapshot().count,1);assert.match(f.app.snapshot().error,/Offline/);f.app.stop();
});
test('cookie rotation and temporarily missing items do not announce the same request again',async()=>{
 const f=fixture();await flush();
 f.profile.cookies.emit('changed',{}, {name:'session',domain:'nucleas.app'});
 assert.equal(f.app.snapshot().count,0);assert.equal(f.live.restarts,1);
 f.fire(1500);await flush();assert.equal(f.app.snapshot().count,1);assert.equal(f.notices.length,1);
 f.data({userId:'user',items:[]});f.live.changed();await flush();
 f.data({userId:'user',items:[f.item('run:1')]});f.live.changed();await flush();assert.equal(f.notices.length,1);
 f.data({userId:'user',items:[f.item('run:1'),f.item('run:2')]});f.live.changed();await flush();assert.deepEqual(f.notices.at(-1).ids,['run:2']);
 f.data({userId:'other-user',items:[f.item('run:1')]});f.live.changed();await flush();assert.equal(f.notices.length,3);
 f.app.stop();assert.equal(f.live.stopped,true);
});
test('an answer, snooze or dismissal saved in a window updates the badge without waiting for a poll',async()=>{
 const f=fixture();
 f.data({userId:'user',items:[f.item('run:1',{payload:{jobId:'job1'}}),f.item('run:2')]});
 await flush();assert.equal(f.app.snapshot().count,2);
 f.data({userId:'user',items:[]});
 f.app.changed({jobId:'job1',dismissed:true});assert.equal(f.app.snapshot().count,1);
 f.app.changed({itemId:'run:2'});assert.equal(f.app.snapshot().count,0);
 await flush();assert.equal(f.app.snapshot().count,0);f.app.stop();
});
test('one chime per new batch, silent startup, account switch, repeats and mute',async()=>{
 const f=fixture();await flush();
 const poll=async(userId,soundEnabled,...ids)=>{f.data({userId,soundEnabled,items:ids.map(id=>f.item(id))});f.live.changed();await flush();};
 await poll('user',false,'run:2');
 await poll('user',true,'run:2');
 await poll('user',true,'run:3','run:4');
 await poll('user',true,'run:3','run:4');
 await poll('other',true,'run:5');
 assert.deepEqual(f.notices.map(n=>n.sound),[false,false,true,false]);
 f.app.stop();
});
