import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {lookup} from 'node:dns/promises';
import {get} from 'node:https';
import {gunzipSync,brotliDecompressSync,inflateSync} from 'node:zlib';
import {assertSafePublicHttpsUrl,isSafePublicHost} from '../../src/lib/ai/tools/ssrf';

/** Public company pages only. Pin DNS for each fetch; Chromium never connects to the site itself. */
async function pageResource(raw:string,signal:AbortSignal){
 const url=assertSafePublicHttpsUrl(raw),addresses=await lookup(url.hostname,{family:4,all:true});
 if(!addresses.length||addresses.some(a=>!isSafePublicHost(a.address)))throw Error('Non-public capture destination.');
 return new Promise<{status:number;headers:Record<string,string>;body:Buffer}>((resolve,reject)=>{
  const request=get(url,{agent:false,signal,headers:{'Accept-Encoding':'identity','User-Agent':'Mozilla/5.0 NucleasVideoCapture'},lookup:(_h,_o,cb)=>cb(null,addresses[0].address,4)},response=>{
   let size=0;const chunks:Buffer[]=[];response.on('data',(b:Buffer)=>{size+=b.length;if(size>8*1024*1024)request.destroy(Error('Capture resource too large.'));else chunks.push(b);});response.on('error',reject);
   response.on('end',()=>{try{const headers:Record<string,string>={};for(const [k,v] of Object.entries(response.headers))if(v&& !['content-encoding','content-length','transfer-encoding','set-cookie'].includes(k))headers[k]=Array.isArray(v)?v.join(','):v;
    let body=Buffer.concat(chunks);const enc=response.headers['content-encoding'];const options={maxOutputLength:8*1024*1024};if(enc==='gzip')body=gunzipSync(body,options);if(enc==='br')body=brotliDecompressSync(body,options);if(enc==='deflate')body=inflateSync(body,options);resolve({status:response.statusCode??502,headers,body});}catch(e){reject(e);}});
  });request.setTimeout(12000,()=>request.destroy(Error('Capture resource timed out.')));request.on('error',reject);
 });
}
type CaptureRoute={request:()=>{url:()=>string;method:()=>string;isNavigationRequest:()=>boolean};abort:()=>Promise<void>;fulfill:(data:unknown)=>Promise<void>};
type CapturePage={video:()=>{path:()=>Promise<string>};goto:(url:string,options:object)=>Promise<{status:()=>number}|null>;waitForTimeout:(ms:number)=>Promise<void>;evaluate:(fn:()=>void)=>Promise<void>};
type CaptureContext={routeWebSocket:(pattern:string,handler:(socket:{close:()=>void})=>void)=>Promise<void>;route:(pattern:string,handler:(route:CaptureRoute)=>Promise<void>)=>Promise<void>;newPage:()=>Promise<CapturePage>;close:()=>Promise<void>};
type CaptureBrowser={newContext:(options:object)=>Promise<CaptureContext>;close:()=>Promise<void>};
export async function captureCompanyPages(urls:string[],signal:AbortSignal,deps?:{launch:()=>Promise<CaptureBrowser>;resource?:typeof pageResource}){
 if(!urls.length||urls.length>3)throw Error('Choose one to three company pages.');
 const origins=new Set(urls.map(u=>assertSafePublicHttpsUrl(u).origin));
 const directory=await mkdtemp(path.join(tmpdir(),'nucleas-video-capture-'));
 let browser:CaptureBrowser|undefined;
 try{
  const launch=async()=>{const {chromium}=await import('playwright' as string);return chromium.launch({headless:true,args:['--no-sandbox','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']}) as Promise<CaptureBrowser>;};
  browser=await (deps?.launch??launch)();if(signal.aborted)throw Error('Capture cancelled.');
  const close=()=>{void browser?.close().catch(()=>{});};signal.addEventListener('abort',close,{once:true});
  try{
   const context=await browser.newContext({viewport:{width:1280,height:720},recordVideo:{dir:directory,size:{width:1280,height:720}},serviceWorkers:'block',acceptDownloads:false});
   let requests=0,bytes=0;await context.routeWebSocket('**/*',(socket:{close:()=>void})=>socket.close());
   await context.route('**/*',async(route:{request:()=>{url:()=>string;method:()=>string;isNavigationRequest:()=>boolean};abort:()=>Promise<void>;fulfill:(data:unknown)=>Promise<void>})=>{
    const request=route.request();try{
     const target=assertSafePublicHttpsUrl(request.url());if(request.method()!=='GET'||++requests>300||bytes>100*1024*1024||request.isNavigationRequest()&&!origins.has(target.origin))return route.abort();
     const response=await (deps?.resource??pageResource)(target.href,signal);bytes+=response.body.length;await route.fulfill(response);
    }catch{await route.abort();}
   });
   const page=await context.newPage(),video=page.video();
   for(const url of urls){if(signal.aborted)throw Error('Capture cancelled.');const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:25000});if(!response||response.status()>=400)throw Error('A company page could not be captured.');await page.waitForTimeout(2000);for(let i=0;i<3;i++){await page.evaluate(()=>window.scrollBy({top:window.innerHeight*.65,behavior:'smooth'}));await page.waitForTimeout(2000);}}
   await context.close();const file=await video.path();if((await stat(file)).size>128*1024*1024)throw Error('Capture exceeds 128 MB.');return await readFile(file);
  }finally{signal.removeEventListener('abort',close);}
 }finally{await browser?.close().catch(()=>{});const resolved=path.resolve(directory);if(path.dirname(resolved)===path.resolve(tmpdir())&&path.basename(resolved).startsWith('nucleas-video-capture-'))await rm(resolved,{recursive:true,force:true});}
}
