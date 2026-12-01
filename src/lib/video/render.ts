import type {CraftApi} from './client';
import type {VideoEditor} from './contracts';
export type VideoOutput={capture:boolean;names:()=>string[];take:(name:string)=>Promise<Blob>;clear:()=>void};
/** Dedicated FFmpeg worker: no shared recorder state, silent audio dropping or retained WASM heap. */
export async function encodeVideoMp4(source:Blob,onProgress:(message:string)=>void,signal:AbortSignal){
  const base=`${location.origin}/ffmpeg`;
  const{FFmpeg}=(await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ `${base}/index.js`)) as typeof import('@ffmpeg/ffmpeg');
  const ffmpeg=new FFmpeg();const cancel=()=>ffmpeg.terminate();signal.addEventListener('abort',cancel,{once:true});
  try{
    if(signal.aborted)throw Error('Render cancelled.');
    onProgress('Encoding H.264 video and AAC audio…');
    await ffmpeg.load({coreURL:`${base}/ffmpeg-core-esm.js`,wasmURL:`${base}/ffmpeg-core.wasm`,classWorkerURL:`${base}/worker.js`});
    await ffmpeg.writeFile('input.mov',new Uint8Array(await source.arrayBuffer()));
    ffmpeg.on('progress',({progress})=>{if(Number.isFinite(progress))onProgress(`Encoding preview · ${Math.min(99,Math.round(progress*100))}%`);});
    const code=await ffmpeg.exec(['-i','input.mov','-map','0:v:0','-map','0:a?','-c:v','libx264','-preset','fast','-crf','20','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart','output.mp4'],600000);
    if(code!==0)throw Error('The preview could not be encoded. Audio was not silently removed; the editable source is saved.');
    const bytes=await ffmpeg.readFile('output.mp4');if(typeof bytes==='string'||!bytes.length)throw Error('No rendered video was returned.');
    return new File([new Uint8Array(bytes)],'preview.mp4',{type:'video/mp4'});
  }finally{signal.removeEventListener('abort',cancel);ffmpeg.terminate();}
}
export async function renderVideoPreview(api:CraftApi,output:VideoOutput,editor:VideoEditor,onProgress:(message:string)=>void,signal:AbortSignal){
  const name=`nucleas-${Date.now()}.mov`;output.clear();output.capture=true;
  let job:unknown=editor==='effectcraft'?'render':undefined,rendered=false;
  const cancel=()=>{if(job!==undefined&&!rendered)void api.execute('jobs.cancel',{job}).catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  try{
    if(signal.aborted)throw Error('Render cancelled.');
    onProgress('Rendering edited frames and mixed audio…');
    // Browser H.264 upstream currently attempts native threads. Render a supported intermediate,
    // then encode with our existing single-worker FFmpeg build. Never upload the intermediate.
    if(editor==='filmcraft'){const started=await api.execute('file.exportMedia',{path:`/exports/${name}`,format:'mjpeg',range:'entire',audio:true,audioCodec:'pcm',burnCaptions:true,wait:false}) as {job?:unknown};job=started.job;}
    else {await api.execute('renderQueue.add',{format:'prores',output:`/exports/${name}`,resolution:'full',audio:'auto'});await api.execute('renderQueue.render',{wait:false});}
    const deadline=Date.now()+15*60000;
    while(Date.now()<deadline){
      if(signal.aborted)throw Error('Render stopped. The saved project is available to reopen.');
      const found=output.names().find(n=>n===name||n.endsWith('/'+name));
      if(found){rendered=true;const blob=await output.take(found);return await encodeVideoMp4(blob,onProgress,signal);}
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    throw Error('Render timed out. Inspect the editor’s progress panel before retrying.');
  }finally{signal.removeEventListener('abort',cancel);cancel();output.capture=false;output.clear();}
}
