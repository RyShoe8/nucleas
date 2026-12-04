const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {listWindows,controlWindow}=require('./window-controls.cjs');
function fixture(){const w=new EventEmitter();Object.assign(w,{dead:false,mini:false,isDestroyed(){return this.dead},isMinimized(){return this.mini},isFocused:()=>false,getTitle:()=> 'Comms',close(){this.dead=true;this.emit('closed')},minimize(){this.mini=true},restore(){this.mini=false},show(){},focus(){this.focused=true}});return {w,windows:new Map([['comms:{}',w]])};}
test('controls only the exact registered window and checks completion',async()=>{const {w,windows}=fixture();assert.equal(listWindows(windows)[0].moduleId,'comms');assert.deepEqual(await controlWindow(windows,'foreign','close'),{ok:false,message:'That window is no longer open.'});assert.equal(w.dead,false);assert.equal((await controlWindow(windows,'comms:{}','minimize')).ok,true);assert.equal(w.mini,true);await controlWindow(windows,'comms:{}','restore');assert.equal(w.focused,true);assert.equal((await controlWindow(windows,'comms:{}','close')).ok,true);assert.equal(w.dead,true);});
test('reports a prevented close instead of claiming success',async()=>{const {w,windows}=fixture();w.close=()=>{};assert.equal((await controlWindow(windows,'comms:{}','close')).ok,false);assert.equal(w.dead,false);});
