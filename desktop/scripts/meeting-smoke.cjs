// Offline Electron exercise of the real meeting UI and peer media transport.
const {app,BrowserWindow}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {build}=require('esbuild');
const root=path.resolve(__dirname,'../..'),tmp=path.join(root,'tmp','meeting-smoke');
fs.mkdirSync(tmp,{recursive:true});
app.setPath('userData',path.join(tmp,'profile'));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=async(win,expr)=>{
  for(let i=0;i<100;i++){if(await win.webContents.executeJavaScript(expr))return;await delay(150)}
  throw Error(expr+' failed. '+await win.webContents.executeJavaScript('document.body.innerText'));
};
(async()=>{
  await app.whenReady();
  setTimeout(()=>{console.error('Meeting check timed out');app.exit(1)},60000).unref();
  // Exercise the actual Electron permission callbacks and the same document
  // policy as production. Only the devices and the user's answer are simulated.
  const profile=require('electron').session.fromPartition('meeting-test');
  const {installPermissions}=require('../permissions.cjs');
  let grants=0,deny=true;
  installPermissions({profile,preferences:{},save(){},parentFor:()=>null,
    prompt:async()=>{if(!deny)grants++;return {response:deny?0:1,checkboxChecked:false}}});
  const {match}=require('next/dist/compiled/path-to-regexp');
  await build({entryPoints:[path.join(root,'next.config.ts')],outfile:path.join(tmp,'config.cjs'),format:'cjs',platform:'node'});
  const nextConfig=require(path.join(tmp,'config.cjs')).default;
  const url='https://nucleas.app/os/desktop?module=meeting';
  const policy=async url=>(await nextConfig.headers()).filter(rule=>match(rule.source)(new URL(url).pathname))
    .flatMap(rule=>rule.headers).filter(h=>h.key==='Permissions-Policy').map(h=>h.value).join(', ');
  const header=await policy(url);
  assert.match(await policy('https://nucleas.app/login'),/camera=\(\)/);
  profile.protocol.handle('https',request=>{
    const name=new URL(request.url).pathname;
    if(name==='/os/desktop')return new Response(fs.readFileSync(html),{headers:{'Content-Type':'text/html','Permissions-Policy':header}});
    if(name==='/os/bundle.js'||name==='/os/bundle.css')return new Response(fs.readFileSync(path.join(tmp,path.basename(name))),{headers:{'Content-Type':name.endsWith('.js')?'application/javascript':'text/css'}});
    return new Response(null,{status:404});
  });
  await build({stdin:{contents:`
import {createRoot} from 'react-dom/client';
import Meeting from './src/components/os/modules/workspace/MeetingRoom';
const state={people:[{id:'one',name:'Sam'},{id:'two',name:'Alex'}],invited:['one'],host:true,private:false,seats:[],available:[{id:'design',name:'Mia',specialty:'Design'}],revision:0,plan:'',status:'draft'};
const send=(d,status=200)=>new Response(JSON.stringify(d),{status});
window.fetch=async(url,options={})=>{
  const b=JSON.parse(options.body||'{}');
  if(url.endsWith('/room')){
    if(b.action==='invite'){if(b.kind==='person')state.invited.push(b.id);else state.seats.push(state.available[0])}
    if(b.action==='plan'){
      if(b.revision!==state.revision)throw Error('stale edit');
      state.plan=b.text;state.revision++;state.status=b.decision==='approve'?'approved':'draft';
    }
    return send(state);
  }
  if(url.endsWith('/voice'))return send({},503);
  if(url.endsWith('/call')){
    const peers=JSON.parse(localStorage.getItem('peers')||'{}');
    if(b.action==='join')peers[b.key]={key:b.key,name:'Peer'};
    if(b.action==='signal')peers[b.to].description=b.description;
    if(b.action==='leave')delete peers[b.key];
    else peers[b.key].camera=b.camera;
    localStorage.setItem('peers',JSON.stringify(peers));
    return send({iceServers:[],peers:Object.values(peers).filter(p=>p.key!==b.key).map(p=>({...p,description:peers[b.key]?.description}))});
  }
  return send({messages:[],more:false});
};
window.clickText=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text)).click();
window.change=()=>{state.revision++;state.plan='Another draft';window.dispatchEvent(new Event('focus'))};
createRoot(document.getElementById('root')).render(<Meeting id="one" title="Launch planning" back={()=>{}} prepare={()=>{}}/>);
`,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',outfile:path.join(tmp,'bundle.js'),plugins:[{name:'mock',setup(b){
    b.onResolve({filter:/TeamChat$|useOfficeVisit$|serverSpeech$/},a=>({path:a.path,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export const post=(url,body)=>fetch(url,{body:JSON.stringify(body)}); export const officeMeeting=()=>{}; export const startSpeechCapture=()=>({cancel(){},done:new Promise(()=>{})})"}));
  }}]});
  const html=path.join(tmp,'index.html');
  fs.writeFileSync(html,'<link rel="stylesheet" href="bundle.css"><div id="root" style="height:600px"></div><script src="bundle.js"></script>');
  const open=async()=>{
    const win=new BrowserWindow({show:false,width:1000,height:720,webPreferences:{session:profile,backgroundThrottling:false}});
    win.webContents.setAudioMuted(true);
    await win.loadURL(url);await check(win,"document.body.innerText.includes('Voice')");return win;
  };
  const a=await open(),b=await open();
  assert.equal(await a.webContents.executeJavaScript("document.featurePolicy.allowsFeature('camera')"),true,header);
  assert.match(await policy('https://nucleas.app/os'),/camera=\(self\)/);
  const run=expr=>a.webContents.executeJavaScript(expr);
  await run("localStorage.clear();clickText('People')");
  await check(a,"document.body.innerText.includes('Alex')");
  await run("clickText('Alex')");
  await check(a,"document.body.innerText.includes('✓ Alex')");
  await run("clickText('Mia')");
  await check(a,"document.body.innerText.includes('✓ Mia')");
  await run(`clickText('Done');const t=document.querySelector('[aria-label="Meeting plan"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Plan A');t.dispatchEvent(new Event('input',{bubbles:true}));change()`);
  await check(a,"document.body.innerText.includes('Plan changed')");
  await run("clickText('Keep my edits')");
  await delay(100);await run("clickText('Save draft')");
  await check(a,"document.body.innerText.includes('Saved draft')");
  await run("clickText('Approve plan')");
  await check(a,"document.body.innerText.includes('Approved')");
  assert.equal(await run("document.querySelector('[aria-label=\"Meeting plan\"]').value"),'Plan A');
  await run("clickText('Video')");
  await check(a,"document.body.innerText.includes('Allow camera and microphone access')");
  deny=false;
  await run("clickText('Voice')");
  await b.webContents.executeJavaScript("clickText('Video')");
  for(const win of [a,b])await check(win,"[...document.querySelectorAll('video')].some(v=>!v.muted&&v.srcObject?.getAudioTracks().some(t=>!t.muted))");
  await check(a,"[...document.querySelectorAll('video')].some(v=>!v.muted&&v.videoWidth>0)");
  await run("clickText('Mute')");
  await check(a,"document.body.innerText.includes('Unmute')");
  await run("clickText('Start video')");
  await check(b,"[...document.querySelectorAll('video')].some(v=>!v.muted&&v.videoWidth>0)");
  for(const win of [a,b]){
    await win.webContents.executeJavaScript("window.tracks=[...document.querySelectorAll('video')].find(v=>v.muted).srcObject.getTracks();clickText('Leave call')");
    await check(win,"tracks.every(t=>t.readyState==='ended')");
    win.destroy();
  }
  assert.ok(grants>=2,'Expected separate microphone and camera requests');
  console.log('Meeting permissions, invite, edit conflict, approval, audio, two-way video, mute and disconnect passed.');app.quit();
})().catch(e=>{console.error(e);app.exit(1)});
