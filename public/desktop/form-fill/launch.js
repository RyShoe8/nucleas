const automatic=new URLSearchParams(location.search).get('auto')==='1';
const token=location.hash.slice(1);history.replaceState(null,'',location.pathname);
const status=document.getElementById('status'),setup=document.getElementById('setup'),retry=document.getElementById('retry');
let localClaim=false,packet,busy=false,complete=false,requestId;
function ping(){window.postMessage({type:'nucleas-fill-ping'},location.origin);}
window.addEventListener('message',async event=>{
  if(event.source!==window||event.origin!==location.origin)return;
  if(requestId&&event.data?.type==='nucleas-fill-result'&&event.data.requestId===requestId){
    busy=false;complete=!event.data.error;retry.hidden=complete;status.textContent=event.data.error||(event.data.permissionNeeded?'Allow access to the directory in the extension tab that just opened.':packet.execute?'Nucleas is working in the directory tab. Follow any prompts there.':'The destination is opening in your browser. Review the filled fields and submit there.');return;
  }
  if(event.data?.type!=='nucleas-fill-ready'||busy||complete)return;
  if(automatic&&!event.data.execution)return;
  if(!/^[a-f0-9]{64}$/.test(token)){status.textContent='Open a prepared form from Nucleas to start.';setup.hidden=false;return;}
  localClaim=true;busy=true;setup.hidden=true;retry.hidden=true;
  try{
    if(!packet){const response=await fetch('/api/public/browser-fill',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),credentials:'omit',cache:'no-store'});packet=await response.json();if(!response.ok){const error=packet.error;packet=null;throw Error(error);}}
    if(packet.execute && !event.data.execution){
      busy=false;setup.hidden=false;retry.hidden=false;
      status.textContent='Update the Nucleas extension to 0.3.0 or later, reload it and try again.';
      return;
    }
    requestId=crypto.randomUUID();window.postMessage({type:'nucleas-fill-open',requestId,packet},location.origin);status.textContent='Opening the prepared entry…';
  }catch(error){busy=false;status.textContent=error.message;retry.hidden=false;}
});
retry.onclick=ping;
ping();
setTimeout(()=>{if(!localClaim&&!busy&&!complete)ping();},800);
setTimeout(async()=>{
  if(localClaim||complete||busy)return;
  setup.hidden=false;
  if(!automatic||!/^[a-f0-9]{64}$/.test(token)){
    retry.hidden=false;status.textContent='Install the Nucleas Form Assistant once to fill forms in this browser.';return;
  }
  // Never switch executors once the extension has started claiming the packet.
  complete=true;retry.hidden=true;
  status.textContent='No compatible extension answered. Checking the remote worker…';
  try{
    const response=await fetch('/api/public/browser-fill',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,event:'extension_absent'}),credentials:'omit',cache:'no-store'});
    const result=await response.json();
    status.textContent=result.queued?'Queued with the remote worker. Return to Nucleas to follow progress.':result.error||'Check the entry in Nucleas.';
  }catch{status.textContent='Could not confirm the handoff. Check the entry in Nucleas before retrying.';}
},automatic?4000:1800);
