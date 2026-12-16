const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('snooze validates the current item and removes it from the badge immediately',async()=>{
 const f=fixture();await flush();
 await assert.rejects(f.handlers.get('attention:snooze')(f.event(),{itemId:'run:1',days:2}),/1, 3 or 7/);
 await assert.rejects(f.handlers.get('attention:snooze')(f.event(),{itemId:'foreign',days:1}),/waiting item/);
 await f.handlers.get('attention:snooze')(f.event(),{itemId:'run:1',days:3});
 assert.equal(f.app.snapshot().count,0);
 assert.deepEqual(JSON.parse(f.requests.at(-1).options.body),{itemId:'run:1',days:3});
 assert.equal(f.requests.at(-1).options.method,'POST');f.app.stop();
});
test('answer posts to the answer route for the current item and removes it',async()=>{
 const f=fixture();await flush();
 await assert.rejects(f.handlers.get('attention:answer')(f.event(),{itemId:'foreign',response:{kind:'retry'}}),/no longer waiting/);
 await assert.rejects(f.handlers.get('attention:answer')(f.event(),{itemId:'run:1'}),/no longer waiting/);
 await f.handlers.get('attention:answer')(f.event(),{itemId:'run:1',response:{kind:'retry'}});
 assert.equal(f.requests.at(-1).url,'https://nucleas.app/api/os/attention/answer');
 assert.deepEqual(JSON.parse(f.requests.at(-1).options.body),{itemId:'run:1',response:{kind:'retry'}});
 assert.equal(f.app.snapshot().count,0);f.app.stop();
});
function fixture(notify){
 const handlers=new Map(),timers=new Map(),windows=[],opened=[],requests=[];let timerId=0;const live={restart(){this.restarts=(this.restarts||0)+1;},stop(){this.stopped=true;}};
 let data={userId:'user',intervalMinutes:0,items:[{id:'run:1',title:'Review result',companyName:'PlayBound',moduleId:'team',payload:{companyId:'c',runId:'1'},answer:{kind:'retry'}}]};
 class Window extends EventEmitter{
  constructor(options){super();this.options=options;windows.push(this);this.webContents=new EventEmitter();this.webContents.mainFrame={url:pathToFileURL(path.join(__dirname,'renderer/attention.html')).href};this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{};}
  isDestroyed(){return !!this.destroyed;}destroy(){this.destroyed=true;this.emit('closed');}getSize(){return[this.options.width,this.options.height];}setBounds(bounds){Object.assign(this.options,bounds);}isMinimized(){return !!this.minimized;}minimize(){this.minimized=true;this.emit('minimize');}restore(){this.minimized=false;this.emit('restore');}isMaximized(){return !!this.maximized;}maximize(){this.maximized=true;}unmaximize(){this.maximized=false;}show(){}showInactive(){this.passive=true;}focus(){this.emit('focus');}async loadFile(){queueMicrotask(()=>this.emit('ready-to-show'));}
 }
 const profile={cookies:new EventEmitter(),fetch:async(url,options)=>{requests.push({url,options});return{ok:true,status:200,json:async()=>data};}};
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'attention.cjs'),'utf8'),{module,__dirname,AbortController,AbortSignal,console,
  setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id),
  require:name=>name==='./live-changes.cjs'?{startLiveChanges:options=>{live.changed=options.changed;return live;}}:name==='electron'?{BrowserWindow:Window,screen:{getPrimaryDisplay:()=>({workArea:{x:0,y:0,width:1600,height:900}})},ipcMain:{handle:(id,fn)=>handlers.set(id,fn),removeHandler:id=>handlers.delete(id)}}:require(name),
 });
 const app=module.exports.startAttention({profile,notify,catalog:[{id:'team'}],openModule:value=>opened.push(value),changed(){}});
 const event=()=>({sender:windows.at(-1).webContents,senderFrame:windows.at(-1).webContents.mainFrame});
 const fire=ms=>{for(const [id,t]of [...timers])if(t.ms===ms){timers.delete(id);t.fn();}};
 return{app,handlers,windows,profile,requests,opened,event,fire,data:next=>{data=next;},timers,live};
}
test('notifications use the saved session and accept IPC only from their own trusted local frame',async()=>{
 const f=fixture();await flush();assert.equal(f.windows.length,1);assert.equal(f.windows[0].passive,true);
 assert.equal(f.app.snapshot().count,1);assert.equal(f.requests[0].url,'https://nucleas.app/api/os/attention');
 assert.throws(()=>f.handlers.get('attention:state')({sender:{},senderFrame:{}}),/Not allowed/);
 assert.throws(()=>f.handlers.get('attention:state')({...f.event(),senderFrame:{...f.event().senderFrame}}),/Not allowed/);
 await assert.rejects(f.handlers.get('attention:interval')(f.event(),5),/available interval/);
 await f.handlers.get('attention:interval')(f.event(),120);assert.equal(JSON.parse(f.requests.at(-1).options.body).intervalMinutes,120);
 assert.throws(()=>f.handlers.get('attention:open')(f.event(),'not-current'),/no longer waiting/);
 f.handlers.get('attention:open')(f.event(),'run:1');assert.equal(f.opened[0].payload.runId,'1');f.app.stop();assert.equal(f.handlers.size,0);assert.equal(f.timers.size,0);
});
test('resolved work disappears, repeated polls do not create duplicate popups, and sign-out clears data',async()=>{
 const f=fixture();await flush();f.fire(9000);f.fire(60000);await flush();assert.equal(f.windows.length,1);
 f.data({userId:'user',intervalMinutes:60,items:[]});f.fire(60000);await flush();assert.equal(f.app.snapshot().count,0);
 f.profile.cookies.emit('changed',{}, {name:'session',domain:'nucleas.app'});assert.equal(f.app.snapshot().count,0);assert.ok([...f.timers.values()].some(t=>t.ms===1500));
 f.app.stop();assert.equal(f.profile.cookies.listenerCount('changed'),0);
});

test('cookie rotation and temporarily missing items do not announce the same request again',async()=>{
 const f=fixture();await flush();f.fire(9000);
 f.profile.cookies.emit('changed',{}, {name:'session',domain:'nucleas.app'});
 assert.equal(f.app.snapshot().count,0);assert.equal(f.live.restarts,1);
 f.fire(1500);await flush();assert.equal(f.app.snapshot().count,1);assert.equal(f.windows.length,1);
 const item={id:'run:1',title:'Review result',companyName:'PlayBound',moduleId:'team',payload:{runId:'1'}};
 f.data({userId:'user',items:[]});f.live.changed();await flush();
 f.data({userId:'user',items:[item]});f.live.changed();await flush();assert.equal(f.windows.length,1);
 f.data({userId:'user',items:[item,{...item,id:'run:2'}]});f.live.changed();await flush();assert.equal(f.windows.length,2);
 f.fire(9000);f.data({userId:'other-user',items:[item]});f.live.changed();await flush();assert.equal(f.windows.length,3);
 f.app.stop();assert.equal(f.live.stopped,true);
});
test('a saved dismissal updates the badge immediately without waiting for a poll',async()=>{
 const f=fixture();
 f.data({userId:'user',intervalMinutes:0,items:[{id:'run:1',title:'Review result',companyName:'PlayBound',moduleId:'team',payload:{jobId:'job1'}}]});
 await flush();assert.equal(f.app.snapshot().count,1);
 f.data({userId:'user',intervalMinutes:0,items:[]});
 f.app.changed({jobId:'job1',dismissed:true});
 assert.equal(f.app.snapshot().count,0);
 await flush();assert.equal(f.requests.length,2);assert.equal(f.app.snapshot().count,0);
 f.app.stop();
});

test('interactive Needs You resizes, stays open on blur, minimizes and restores without resetting bounds',async()=>{
 const f=fixture();await flush();f.app.show();const win=f.windows[0];
 assert.equal(win.options.resizable,true);assert.equal(win.options.alwaysOnTop,false);
 win.setBounds({x:140,y:90,width:700,height:650});win.emit('blur');f.fire(9000);assert.equal(win.isDestroyed(),false);
 f.handlers.get('attention:minimize')(f.event());assert.equal(win.isMinimized(),true);
 f.app.show();assert.equal(win.isMinimized(),false);assert.equal(win.options.width,700);assert.equal(win.options.x,140);
 f.handlers.get('attention:maximize')(f.event());assert.equal(win.isMaximized(),true);
 f.handlers.get('attention:maximize')(f.event());assert.equal(win.isMaximized(),false);
 assert.throws(()=>f.handlers.get('attention:minimize')({sender:{},senderFrame:{}}),/Not allowed/);
 f.handlers.get('attention:close')(f.event());assert.equal(win.isDestroyed(),true);
 f.app.show();assert.equal(f.windows.length,2);f.app.stop();
});

test('one chime per new batch, silent startup, account switch, repeats and mute',async()=>{
 const sounds=[];
 const f=fixture((items,sound)=>sounds.push(sound));await flush();
 f.app.show();await flush();
 const event=f.event();
 await assert.rejects(f.handlers.get('attention:sound')(event,1));
 await f.handlers.get('attention:sound')(event,false);
 assert.deepEqual(JSON.parse(f.requests.at(-1).options.body),{soundEnabled:false});
 assert.equal(f.handlers.get('attention:state')(event).soundEnabled,false);
 const poll=async(userId,soundEnabled,...ids)=>{
   f.data({userId,soundEnabled,items:ids.map(id=>({id,title:'Review',companyName:'PlayBound',moduleId:'team',payload:{runId:'1'}}))});
   f.live.changed();await flush();
 };
 await poll('user',false,'run:2');
 await poll('user',true,'run:2');
 await poll('user',true,'run:3','run:4');
 await poll('user',true,'run:3','run:4');
 await poll('other',true,'run:5');
 assert.deepEqual(sounds,[false,false,true,false]);
 f.app.stop();
});
