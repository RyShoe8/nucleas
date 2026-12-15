// Runs only on the dedicated, script-free-of-analytics Nucleas handoff page.
if(!globalThis.nucleasFillBridgeInstalled){
globalThis.nucleasFillBridgeInstalled=true;
window.addEventListener('message',async event=>{
  if(event.source!==window||event.origin!=='https://nucleas.app')return;
  const data=event.data;
  if(data?.type==='nucleas-fill-ping')window.postMessage({type:'nucleas-fill-ready',execution:true},event.origin);
  if(data?.type!=='nucleas-fill-open'||typeof data.requestId!=='string')return;
  try{
    const result=await chrome.runtime.sendMessage({type:'open',packet:data.packet});
    window.postMessage({type:'nucleas-fill-result',requestId:data.requestId,...result},event.origin);
  }catch{window.postMessage({type:'nucleas-fill-result',requestId:data.requestId,error:'Extension disconnected. Reload this page.'},event.origin);}
});
}
