import {Viewer} from './js/viewer.js';
import {validateGlb,MAX_MODEL_BYTES} from './validate.mjs';
import {motionCheck} from './js/motioncheck.js';
const $=id=>document.getElementById(id);
let viewer, dirty=false, busy=false;
async function confirmReplacement(){
  if(!dirty)return true;
  const dialog=document.createElement('dialog');
  const message=document.createElement('p');message.textContent='You have unsaved edits. Save them first, or discard them to open another model.';
  const keep=document.createElement('button');keep.textContent='Keep editing';
  const discard=document.createElement('button');discard.textContent='Discard and open';
  dialog.append(message,keep,discard);document.body.append(dialog);
  return new Promise(resolve=>{let timer;const finish=value=>{clearTimeout(timer);dialog.close();dialog.remove();resolve(value);};keep.onclick=()=>finish(false);discard.onclick=()=>finish(true);dialog.oncancel=e=>{e.preventDefault();finish(false);};timer=setTimeout(()=>finish(false),20000);dialog.showModal();});
}
const status=(text,error=false)=>{ $('status').textContent=text; $('status').dataset.error=String(error); };
try { viewer=new Viewer($('viewport'),{preserveTransform:true,controls:'orbit'}); } catch(e) { status(`3D rendering unavailable: ${e.message}`,true); }
if(viewer){
  // Idle models do not continuously render; visibility changes suspend even playback.
  viewer.renderer.setAnimationLoop(null);
  let raf=0, until=0, previous=0, visible=true;
  function wake(){until=performance.now()+450;if(!raf&&!document.hidden&&visible){viewer.clock.getDelta();raf=requestAnimationFrame(frame);}}
  function frame(now){raf=0;if(document.hidden||!visible)return;
    if(now-previous>=1000/30){viewer.frame();previous=now;const t=viewer.timeInfo();$('timeline').max=String(Math.max(1,t?.frames||1));$('timeline').value=String(t?.frame||0);$('frame-number').textContent=String(t?.frame||0);}
    if(now<until || (viewer.current&&viewer.playing) || viewer.spin || viewer.gizmo.animating)raf=requestAnimationFrame(frame);
  }
  for(const event of ['pointerdown','pointermove','wheel','keydown'])$('viewport').addEventListener(event,wake,{passive:true});
  const resize=new ResizeObserver(()=>{if(visible&&!document.hidden){viewer.frame();wake();}});resize.observe($('viewport'));
  document.addEventListener('visibilitychange',()=>{cancelAnimationFrame(raf);raf=0;viewer.clock.getDelta();if(!document.hidden)wake();});
  window.addEventListener('pagehide',()=>{cancelAnimationFrame(raf);resize.disconnect();viewer.resizeObserver?.disconnect();viewer.orbit.dispose();viewer.tc.dispose();viewer.renderer.dispose();viewer.renderer.forceContextLoss();});
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  function sync(){
    const s=viewer.snapshot();$('empty').hidden=!!s.model;$('empty').style.display=s.model?'none':'grid';
    $('name').textContent=s.model?.name||'No model loaded';
    $('stats').textContent=s.model?`${s.model.tris?.toLocaleString()||0} triangles · ${s.model.bones||0} bones · ${s.clips.length} clips`:'Orbit by dragging. Scroll to zoom.';
    $('clips').replaceChildren(...(s.clips.length?s.clips:[{name:'No clips'}]).map(c=>{const o=document.createElement('option');o.value=c.name;o.textContent=c.name;return o;}));
    if(s.current)$('clips').value=s.current;
    const parts=[];viewer.model?.traverse(o=>{if((o===viewer.model||o.isMesh)&&!o.userData.isOutline&&parts.length<1000){const option=document.createElement('option');option.value=o.uuid;option.textContent=o===viewer.model?'Entire model':o.name||`Mesh ${parts.length}`;parts.push(option);}});$('parts').replaceChildren(...parts);if(viewer.selected)$('parts').value=viewer.selected.uuid;
    $('undo').disabled=!s.undo;$('redo').disabled=!s.redo;
    for(const id of ['save','export','play','reduce','resize-textures','capture'])$(id).disabled=!s.model||busy;
    $('check-motion').disabled=!s.current||busy;$('timeline').disabled=!s.current||busy;
    document.querySelectorAll('[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===s.tool)));
    wake();
  }
  viewer.addEventListener('change',sync);
  viewer.addEventListener('toast',e=>status(e.detail.text));
  async function run(fn){if(busy)return;busy=true;sync();try{await fn();}catch(e){status(e.message||'The operation could not complete.',true);}finally{busy=false;sync();}}
  async function open(input,as){const file=input.files[0];input.value='';if(!file)return;
    await run(async()=>{if(file.size>MAX_MODEL_BYTES)throw Error('Maximum GLB size is 64 MB.');const bytes=await file.arrayBuffer();validateGlb(bytes);if(as==='model'&&!await confirmReplacement())return;status('Opening model…');await viewer.openBuffer(bytes,file.name,{as});dirty=true;if(as==='model')parent.postMessage({channel:'nucleas-three-d',type:'new-model'},location.origin);status('Opened locally. Save GLB to preserve your work.');});
  }
  $('file').onchange=()=>open($('file'),'model');$('motion').onchange=()=>open($('motion'),'animation');
  document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>viewer.setTool(b.dataset.tool));
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{viewer.viewFrom(b.dataset.view);wake();});
  $('frame').onclick=()=>{viewer.frameModel();wake();};
  for(const action of ['undo','redo'])$(action).onclick=()=>{viewer[action]();dirty=true;};
  viewer.tc.addEventListener('mouseUp',()=>{dirty=true;});
  for(const key of ['grid','bones'])$(key).onchange=()=>viewer.set(key,$(key).checked);
  $('shading').onchange=()=>viewer.set('shading',$('shading').value);
  $('clips').onchange=()=>viewer.play($('clips').value);
  $('play').onclick=()=>viewer.setPlaying(!viewer.playing);
  $('speed').onchange=()=>viewer.setSpeed(Number($('speed').value));
  $('parts').onchange=()=>{const part=viewer.model?.getObjectByProperty('uuid',$('parts').value);if(part)viewer.select(part);};
  $('timeline').oninput=()=>{viewer.setPlaying(false);viewer.seekFrame(Number($('timeline').value));wake();};
  $('reduce').onclick=()=>run(async()=>{await viewer.decimate(Number($('reduction').value));dirty=true;status('Mesh reduced. Inspect the shape; Undo restores it.');});
  $('resize-textures').onclick=()=>run(async()=>{await viewer.resizeTextures(Number($('texture-size').value));dirty=true;status('Textures resized. Inspect the detail before saving.');});
  $('check-motion').onclick=()=>run(async()=>{status('Checking current motion locally…');const report=await motionCheck(viewer,[viewer.current?.clip.name],{pictures:false});$('motion-report').hidden=false;$('motion-report').textContent=JSON.stringify(report,null,2);status('Motion checks complete. These are heuristics, not an approval.');});
  $('capture').onclick=()=>run(async()=>{const blob=await viewer.screenshot({transparent:$('transparent').checked,scale:1});if(!blob)throw Error('Image capture failed.');const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='nucleas-model.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);status('PNG downloaded. Import it into your creative or video project.');});
  async function download(format){await run(async()=>{status('Preparing export…');const result=await viewer.exportModel(format);const url=URL.createObjectURL(new Blob([result.data],{type:'application/octet-stream'}));const a=document.createElement('a');a.href=url;a.download=`${(viewer.modelName||'model').replace(/[^a-z0-9_-]/gi,'-')}.${result.ext}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);if(format==='glb')dirty=false;status('Export downloaded. AI source labels are preserved.');});}
  $('save').onclick=()=>download('glb');$('export').onclick=()=>download($('format').value);
  const reply=data=>parent.postMessage({channel:'nucleas-three-d',...data},location.origin);
  window.addEventListener('message',async event=>{
    if(event.source!==parent||event.origin!==location.origin||event.data?.channel!=='nucleas-three-d')return;
    const data=event.data;
    if(data.type==='visibility'){visible=data.visible===true;if(!visible){cancelAnimationFrame(raf);raf=0;}else{viewer.clock.getDelta();wake();}return;}
    if(data.type==='saved'){dirty=false;return;}
    if(!['open','export','capture'].includes(data.type))return;
    if(busy){reply({id:data.id,error:'Editor is busy. Try again when it finishes.'});return;}
    await run(async()=>{try{
        if(data.type==='open'){validateGlb(data.bytes);if(!await confirmReplacement())throw Error('Open cancelled. Your unsaved edits are still in the editor.');await viewer.openBuffer(data.bytes,String(data.name||'model.glb'),{as:'model'});dirty=false;reply({id:data.id,opened:true});}
        else if(data.type==='export'){if(!viewer.model)throw Error('Open a model first.');const result=await viewer.exportModel('glb');reply({id:data.id,bytes:result.data,name:viewer.modelName});}
        else if(data.type==='capture'){if(!viewer.model)throw Error('Open a model first.');const blob=await viewer.screenshot({transparent:$('transparent').checked,scale:1});if(!blob)throw Error('Image capture failed.');reply({id:data.id,bytes:await blob.arrayBuffer(),name:viewer.modelName});}
    }catch(e){reply({id:data.id,error:e.message});throw e;}});
  });
  reply({type:'ready'});
  sync();
}
