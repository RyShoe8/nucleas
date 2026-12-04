const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createBarHints} = require('./renderer/floating-hints.js');
function fixture() {
  const sent=[], callbacks=[], handlers={};
  let hover=true, focus=false;
  const button={isConnected:true, dataset:{hint:'Office'}, matches:s=>s===':hover'?hover:focus, addEventListener:(name,fn)=>handlers[name]=fn};
  const hints=createBarHints(value=>sent.push(value),3000,{setTimeout:fn=>{callbacks.push(fn);return callbacks.length;},clearTimeout:()=>{}});
  hints.bind(button);
  return {hints,sent,callbacks,handlers,button,hover:v=>hover=v,focus:v=>focus=v};
}
test('only genuine hover movement or keyboard focus schedules a tooltip',()=>{
 const f=fixture();f.handlers.focus();assert.equal(f.callbacks.length,0);
 f.handlers.pointermove({buttons:0,movementX:0,movementY:0});assert.equal(f.callbacks.length,0);
 f.handlers.pointermove({buttons:0,movementX:2,movementY:0});f.callbacks[0]();assert.deepEqual(f.sent.at(-1),{text:'Office'});
});
test('leaving, clicking, or hiding invalidates already queued callbacks',()=>{
 for(const event of ['pointerleave','pointerdown','blur']) {const f=fixture();f.handlers.pointermove({buttons:0,movementX:1});f.handlers[event]();f.callbacks[0]();assert.equal(f.sent.at(-1),null);}
});
test('removed buttons and expired hover cannot show stale hints',()=>{
 const f=fixture();f.handlers.pointermove({buttons:0,movementX:1});f.hover(false);f.callbacks[0]();assert.equal(f.sent.at(-1),null);
 f.button.isConnected=false;f.hover(true);f.callbacks[0]();assert.equal(f.sent.at(-1),null);
});
