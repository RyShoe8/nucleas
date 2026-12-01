import type {MediaEvidence} from './productionContract';
const wait=(node:HTMLMediaElement,event:string)=>new Promise<void>((resolve,reject)=>{const t=setTimeout(()=>finish(Error('Media decoding timed out.')),20000);const good=()=>finish();const bad=()=>finish(Error('Media could not be decoded.'));function finish(error?:Error){clearTimeout(t);node.removeEventListener(event,good);node.removeEventListener('error',bad);if(error)reject(error);else resolve();}node.addEventListener(event,good,{once:true});node.addEventListener('error',bad,{once:true});});
export async function inspectMedia(file:File,id:string,speech:boolean,signal:AbortSignal,progress:(text:string)=>void):Promise<MediaEvidence>{
  const evidence:MediaEvidence={id,duration:0,width:0,height:0,frames:[],audio:speech?'silent':'unchecked',transcript:[],warnings:[]};
  const image=/\.(png|jpe?g|webp|gif)$/i.test(file.name),url=URL.createObjectURL(file);
  try{
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;const ctx=canvas.getContext('2d')!;
    const fit=(w:number,h:number)=>{const ratio=Math.min(640/w,640/h,1);canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));};
    if(image){const img=new Image();await new Promise<void>((ok,no)=>{img.onload=()=>ok();img.onerror=()=>no(Error('Image cannot be read.'));img.src=url;});evidence.audio='silent';evidence.width=img.width;evidence.height=img.height;fit(img.width,img.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);evidence.frames=[{time:0,image:canvas.toDataURL('image/jpeg',.7)}];return evidence;}
    const video=document.createElement('video');video.muted=true;video.preload='auto';const loaded=wait(video,'loadeddata');video.src=url;
    try{await loaded;evidence.duration=video.duration;evidence.width=video.videoWidth;evidence.height=video.videoHeight;if(!Number.isFinite(video.duration)||video.duration>1200)throw Error('Split footage into clips shorter than 20 minutes.');
      if(video.videoWidth&&video.videoHeight){fit(video.videoWidth,video.videoHeight);
      for(const fraction of [.02,.33,.66,.95]){if(signal.aborted)throw Error('Cancelled');const time=Math.min(video.duration-.01,video.duration*fraction);const seek=wait(video,'seeked');video.currentTime=Math.max(.001,time);await seek;ctx.drawImage(video,0,0,canvas.width,canvas.height);evidence.frames.push({time,image:canvas.toDataURL('image/jpeg',.65)});}}
    }finally{video.removeAttribute('src');video.load();}
    if(speech){
      const audio=new AudioContext();let recognizer:Worker|undefined;
      try{
        const buffer=await audio.decodeAudioData(await file.arrayBuffer());
        const offline=new OfflineAudioContext(1,Math.ceil(buffer.duration*16000),16000),source=offline.createBufferSource();source.buffer=buffer;source.connect(offline.destination);source.start();const samples=(await offline.startRendering()).getChannelData(0);
        let power=0;for(let i=0;i<samples.length;i+=16)power+=samples[i]**2;
        if(Math.sqrt(power/Math.ceil(samples.length/16))<.002)return evidence;
        progress('Transcribing source audio with the free local speech model');
        const config=await(await fetch('/video-studio/speech-worker.json')).json();if(!/^\/animation-studio\/assets\/whisper\.worker-[\w-]+\.js$/.test(config.url))throw Error('Speech worker is unavailable.');
        recognizer=new Worker(config.url,{type:'module'});const worker=recognizer;
        const result=await new Promise<{chunks:{text:string;timestamp:[number,number]}[]}>((resolve,reject)=>{
          const timer=setTimeout(()=>done(Error('Speech analysis exceeded its time limit.')),12*60000);const abort=()=>done(Error('Cancelled'));signal.addEventListener('abort',abort,{once:true});
          function done(error?:Error,data?:{chunks:{text:string;timestamp:[number,number]}[]}){clearTimeout(timer);signal.removeEventListener('abort',abort);if(error)reject(error);else resolve(data!);}
          worker.onerror=()=>done(Error('Speech model could not start.'));worker.onmessage=({data})=>{if(data.type==='done')done(undefined,data);else if(data.type==='error')done(Error(data.text));else if(data.type==='status')progress(data.text);};worker.postMessage({samples},[samples.buffer]);
        });
        // Retain word timing until cuts are known; then group only the words actually used.
        for(const chunk of result.chunks){const[start,end]=chunk.timestamp;if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!chunk.text.trim())continue;evidence.transcript.push({start,end:Math.min(end,evidence.duration),text:chunk.text.trim()});}
        evidence.audio=evidence.transcript.length?'speech':'silent';
      }catch(error){if(signal.aborted)throw Error('Cancelled');evidence.audio='unavailable';evidence.warnings.push(error instanceof Error?error.message:'Audio could not be analyzed.');}finally{recognizer?.terminate();await audio.close();}
    }
    return evidence;
  }finally{URL.revokeObjectURL(url);}
}
