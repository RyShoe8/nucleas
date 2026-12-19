const {spawn}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');

function speechRuntime(root, cores=os.availableParallelism(), ram=os.totalmem()){
  const model=cores>=6 && ram>=8*1024**3 ? 'base' : 'tiny';
  const exe=path.join(root,'whisper-cli.exe');
  const weights=path.join(root,model+'.bin');
  return {exe,weights,model,threads:Math.min(4,Math.max(1,cores-1)),ready:[exe,weights].every(f=>fs.existsSync(f))};
}

// Fixed executable and arguments. Speech is piped in memory and never written to a temporary file.
function transcribe(runtime,pcm,signal){
  if(!runtime.ready || !(pcm instanceof Uint8Array) || pcm.length<3200 || pcm.length>32*32000 || pcm.length%2)
    return Promise.reject(Error('Local speech is unavailable for this recording.'));
  const wav=Buffer.alloc(44);
  wav.write('RIFF');wav.writeUInt32LE(36+pcm.length,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write('data',36);wav.writeUInt32LE(pcm.length,40);
  return new Promise((resolve,reject)=>{
    const child=spawn(runtime.exe,['-m',runtime.weights,'-t',String(runtime.threads),'-l','en','-nt','-np','-otxt','-of','-','-f','-'],
      {cwd:path.dirname(runtime.exe),windowsHide:true,timeout:25000,signal,stdio:['pipe','pipe','ignore']});
    let output='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',s=>{output+=s;if(output.length>8000)child.kill()});
    child.once('error',()=>reject(Error('Local speech could not start.')));
    child.stdin.on('error',()=>child.kill());
    child.once('close',code=>{
      if(code!==0)return reject(Error('Local speech stopped. Try a shorter command.'));
      const text=output.trim().replace(/\s+/g,' ');
      resolve(/^\[.*\]$|^\(.*\)$/.test(text)?'':text);
    });
    child.stdin.end(Buffer.concat([wav,pcm]));
  });
}
function installSpeech({app,ipcMain,allowed}){
  const runtime=speechRuntime(app.isPackaged&&process.resourcesPath?path.join(process.resourcesPath,'speech'):path.join(__dirname,'native/bin/speech'));
  let active;
  ipcMain.handle('speech:local',async(event,pcm)=>{
    if(!allowed(event))throw Error('Not allowed');
    if(pcm===undefined)return {ready:runtime.ready,model:runtime.model};
    if(active)throw Error('Speech is busy.');
    const controller=new AbortController();
    active=controller;
    const end=()=>controller.abort();
    event.sender.once('destroyed',end);
    try{return await transcribe(runtime,pcm,controller.signal);}
    finally{event.sender.removeListener('destroyed',end);active=undefined;}
  });
}
module.exports={installSpeech,speechRuntime,transcribe};
