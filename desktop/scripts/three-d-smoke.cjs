// Run with desktop/node_modules/electron/dist/electron.exe desktop/scripts/three-d-smoke.cjs.
// Uses an isolated hidden window and local fixtures; never loads user sessions or a live provider.
const {app,BrowserWindow}=require('electron');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../public/three-d');
app.setPath('userData',path.resolve(__dirname,'../../tmp/three-d-smoke-profile'));
app.commandLine.appendSwitch('disable-gpu-sandbox');
const fixture=()=>{
  const json={asset:{version:'2.0',generator:'Tripo test fixture'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,2,0]}]};
  const text=JSON.stringify(json),j=Buffer.from(text.padEnd(Math.ceil(text.length/4)*4,' ')),bin=Buffer.from(new Float32Array([-1,0,0,1,0,0,0,2,0]).buffer),out=Buffer.alloc(28+j.length+bin.length);
  out.writeUInt32LE(0x46546c67,0);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(j.length,12);out.writeUInt32LE(0x4e4f534a,16);j.copy(out,20);out.writeUInt32LE(bin.length,20+j.length);out.writeUInt32LE(0x004e4942,24+j.length);bin.copy(out,28+j.length);return [...out];
};
let server,window;
async function main(){
  server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!p.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{res.setHeader('Content-Type',p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'text/javascript');res.end(fs.readFileSync(p));}catch{res.writeHead(404);res.end();}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));await app.whenReady();
  window=new BrowserWindow({show:false,width:1200,height:800,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const errors=[];window.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message);});
  await window.loadURL(`http://127.0.0.1:${server.address().port}/studio.html`);
  // Exercise the visible-app lifecycle while keeping the test's native window hidden.
  await window.webContents.executeJavaScript(`Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))`);
  await window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const end=Date.now()+10000;const check=()=>{if(document.querySelector('canvas'))resolve();else if(Date.now()>end)reject(Error(document.getElementById('status').textContent));else setTimeout(check,50)};check()})`);
  await window.webContents.executeJavaScript(`window.postMessage({channel:'nucleas-three-d',type:'open',bytes:new Uint8Array(${JSON.stringify(fixture())}).buffer,name:'fixture.glb'},location.origin)`);
  await window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const end=Date.now()+10000;const check=()=>{if(document.getElementById('name').textContent==='fixture')resolve();else if(Date.now()>end)reject(Error(document.getElementById('status').textContent));else setTimeout(check,50)};check()})`);
  const result=await window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{setTimeout(()=>reject(Error('Export timed out')),10000);window.addEventListener('message',function receive(e){if(e.data?.channel==='nucleas-three-d'&&e.data.id==='smoke'&&(e.data.bytes||e.data.error)){window.removeEventListener('message',receive);if(e.data.error)reject(Error(e.data.error));else{const v=new DataView(e.data.bytes);resolve({size:e.data.bytes.byteLength,json:JSON.parse(new TextDecoder().decode(new Uint8Array(e.data.bytes,20,v.getUint32(12,true))))});}}});window.postMessage({channel:'nucleas-three-d',type:'export',id:'smoke'},location.origin)})`);
  assert(result.size>100);assert.match(JSON.stringify(result.json.asset),/Tripo/);
  await new Promise(resolve=>setTimeout(resolve,500));
  const controls=await window.webContents.executeJavaScript(`({parts:document.getElementById('parts').options.length,capture:document.getElementById('capture').disabled,empty:document.getElementById('empty').hidden})`);
  assert(controls.parts>=1);assert.equal(controls.capture,false);assert.equal(controls.empty,true);
  const png=await window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('PNG capture timed out')),10000);window.addEventListener('message',function receive(e){if(e.data?.id==='capture-smoke'&&(e.data.bytes||e.data.error)){window.removeEventListener('message',receive);clearTimeout(timer);if(e.data.error)reject(Error(e.data.error));else resolve([...new Uint8Array(e.data.bytes).slice(0,8)]);}});window.postMessage({channel:'nucleas-three-d',type:'capture',id:'capture-smoke'},location.origin)})`);
  assert.deepEqual(png,[137,80,78,71,13,10,26,10]);
  const screenshot=await window.webContents.capturePage();fs.writeFileSync(path.resolve(root,'../../tmp/three-d-smoke.png'),screenshot.toPNG());
  await window.webContents.executeJavaScript(`window.postMessage({channel:'nucleas-three-d',type:'visibility',visible:false},location.origin)`);
  window.setSize(390,844);
  await window.webContents.executeJavaScript(`window.postMessage({channel:'nucleas-three-d',type:'visibility',visible:true},location.origin)`);
  await new Promise(resolve=>setTimeout(resolve,300));
  fs.writeFileSync(path.resolve(root,'../../tmp/three-d-smoke-mobile.png'),(await window.webContents.capturePage()).toPNG());
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.resolve(root,'../../tmp/three-d-smoke-result.json'),JSON.stringify({ok:true,checks:['renderer','GLB import','GLB export','AI provenance retained','desktop and mobile screenshots']}));
  console.log('PASS: renderer, GLB import, export, provenance, desktop/mobile screenshots');
}
main().then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);}).finally(()=>server?.close());
