const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function fixture(granted=true){
 const store={},tabs=new Map(),injections=[];let listener,updated,removed,next=1;
 const chrome={runtime:{getURL:p=>'chrome-extension://fixture/'+p,onMessage:{addListener:fn=>listener=fn},onInstalled:{addListener(){}}},storage:{session:{get:async key=>key===null?{...store}:{[key]:store[key]},set:async data=>Object.assign(store,data),remove:async keys=>{for(const key of [].concat(keys))delete store[key];}}},permissions:{contains:async()=>granted},tabs:{create:async info=>{const tab={id:next++,...info};tabs.set(tab.id,tab);return tab;},update:async(id,data)=>Object.assign(tabs.get(id),data),get:async id=>tabs.get(id),onUpdated:{addListener:fn=>updated=fn},onRemoved:{addListener:fn=>removed=fn}},scripting:{executeScript:async value=>{injections.push(value);return [{result:{filled:2,missing:[]}}];}},action:{setBadgeText:async()=>{}},alarms:{create(){},onAlarm:{addListener(){}}}};
 const calls=[];
 const context={chrome,URL,AbortSignal,fetch:async(url,options)=>{calls.push({url,...JSON.parse(options.body)});return {ok:true,json:async()=>({ok:true})}},crypto:require('node:crypto').webcrypto,console};vm.createContext(context);
 const packet=fs.readFileSync(path.join(__dirname,'packet.js'),'utf8').replaceAll('export ','');
 const worker=fs.readFileSync(path.join(__dirname,'worker.js'),'utf8').replace(/^import .*;\r?\n/gm,'');
 vm.runInContext(packet+'\nfunction fillPrepared(){}\n'+worker,context);
 const message=(data,sender={url:'chrome-extension://fixture/panel.html'})=>new Promise(resolve=>listener(data,sender,resolve));
 return {message,store,tabs,injections,calls,updated:(id)=>updated(id,{status:'complete'}),removed};
}
const packet={version:1,title:'Company',url:'https://directory.org/add',fields:[{label:'Company name',value:'Company'}]};
test('confines entry launch and filling to the trusted bridge and approved target tab',async()=>{
 const f=fixture();
 assert.ok((await f.message({type:'open',packet},{url:'https://evil.org/',frameId:0})).error);
 assert.ok((await f.message({type:'open',packet},{url:'https://nucleas.app/desktop/form-fill/index.html',frameId:1})).error);
 assert.equal((await f.message({type:'open',packet},{url:'https://nucleas.app/desktop/form-fill/index.html',frameId:0})).ok,true);
 assert.equal(f.tabs.get(1).url,packet.url);assert.ok(f.store['task:1']);
 assert.equal((await f.message({type:'fill',tabId:1})).report.filled,2);assert.equal(f.injections.length,1);
 f.tabs.get(1).url='https://other.org/';assert.ok((await f.message({type:'fill',tabId:1})).error);assert.equal(f.injections.length,1);
 f.removed(1);assert.equal(f.store['task:1'],undefined);
});
test('requests destination permission before opening a site and rejects expired entries',async()=>{
 const f=fixture(false),result=await f.message({type:'open',packet},{url:'https://nucleas.app/desktop/form-fill/index.html',frameId:0});
 assert.equal(result.permissionNeeded,true);assert.ok(f.tabs.get(1).url.startsWith('chrome-extension://fixture/panel.html#'));assert.equal(f.injections.length,0);
 const id=f.tabs.get(1).url.split('#')[1];assert.ok((await f.message({type:'allow',id})).error);
 f.store['pending:'+id].expiresAt=0;assert.equal((await f.message({type:'pending',id})).task,null);
});

test('only the assigned top-level tab can reserve one send and report its receipt',async()=>{
 const f=fixture();
 const task={...packet,execute:true,target:'https://company.org/',executionToken:'a'.repeat(64)};
 await f.message({type:'open',packet:task},{url:'https://nucleas.app/desktop/form-fill/index.html',frameId:0});
 const sender={url:packet.url,frameId:0,tab:{id:1}};
 const send=(event,source=sender)=>f.message({type:'local-step',event},source);
 assert.equal((await f.message({type:'takeover',pause:true},{...sender,frameId:1})).ok,false);
 assert.equal((await f.message({type:'takeover',pause:true},sender)).ok,true);
 assert.equal((await send('reserve')).ok,false);
 assert.equal((await send('advance')).ok,false);
 await f.message({type:'fill',tabId:1});
 assert.equal(f.injections.pop().args[3],true);
 assert.deepEqual(f.calls.map(c=>c.event),['assisted','opened']);
 assert.ok(f.calls.every(c=>Object.keys(c).sort().join(',')==='event,token,url'&&c.url==='https://nucleas.app/api/public/browser-fill'));
 assert.equal((await f.message({type:'takeover',pause:false},sender)).ok,true);
 assert.equal((await send('reserve',{...sender,frameId:1})).ok,false);
 assert.equal((await send('reserve',{...sender,url:'https://other.org/'})).ok,false);
 assert.equal((await send('pending')).ok,false);
 assert.equal((await send('reserve')).ok,true);
 assert.equal((await send('reserve')).ok,false);
 await f.message({type:'fill',tabId:1});
 assert.equal(f.injections[0].args[0].executionToken,undefined);
 assert.equal(f.injections[0].args[2],true);
 assert.equal((await send('pending')).ok,true);
 assert.equal(f.store['task:1'],undefined);
});
