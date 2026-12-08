// Isolated React/retained-page regression. No accounts or external websites are used.
const {app,BrowserWindow}=require('electron');
const {build,transformSync}=require('esbuild');
const fs=require('node:fs');
const http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
app.setPath('userData',path.join(root,'tmp/submission-browser-smoke-profile'));
let server,ui,remote,holdFrame=false,releaseFrame;let terminalRequests=0;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let n=0;n<100;n++){if(await fn())return;await delay(50);}throw Error('Fixture timed out');}
async function main(){
  const bundle=await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import Browser from './src/components/os/modules/jobs/SubmissionBrowser';createRoot(document.getElementById('app')).render(<React.StrictMode><Browser opportunityId={'a'.repeat(24)} onChange={()=>{}}/></React.StrictMode>);",resolveDir:root,loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'error-display',setup(b){b.onResolve({filter:/errors\/ErrorMessage$/},()=>({path:'error',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export default function ErrorMessage({children}){return children}',loader:'js'}));}}]});
  await app.whenReady();
  remote=new BrowserWindow({show:false,width:640,height:480,webPreferences:{contextIsolation:true,nodeIntegration:false}});
  server=http.createServer(async(req,res)=>{
    if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].text);return;}
    if(req.url==='/first'){res.end('<button style="margin:20px" onclick="location.href=\'/second\'">Next page</button>');return;}
    if(req.url==='/second'){res.end('<h1>Second page</h1><input id="field" aria-label="Company" style="margin:20px;width:300px;height:40px">');return;}
    if(req.url==='/api/os/link-submission/handoff'){
      try{
        const parts=[];for await(const chunk of req)parts.push(chunk);const body=JSON.parse(Buffer.concat(parts));
        if(body.action==='frame'&&holdFrame)await new Promise(resolve=>{releaseFrame=resolve;});
        if(body.action==='resume')terminalRequests++;
        const input=body.input;
        if(input?.type==='click'){for(const type of ['mouseDown','mouseUp'])remote.webContents.sendInputEvent({type,x:Math.round(input.x),y:Math.round(input.y),button:'left',clickCount:1});}
        if(input?.type==='text')await remote.webContents.insertText(input.text);
        if(input?.type==='key')for(const type of ['keyDown','keyUp'])remote.webContents.sendInputEvent({type,keyCode:input.key});
        await delay(250); // Navigation and a deliberately slow screenshot request.
        const frame=await remote.webContents.capturePage();res.setHeader('Content-Type','application/json');res.end(JSON.stringify({image:frame.toJPEG(70).toString('base64'),width:640,height:480,title:remote.webContents.getURL().endsWith('/second')?'Second page':'First page',expiresAt:new Date(Date.now()+900000).toISOString()}));
      }catch(e){res.writeHead(500);res.end(JSON.stringify({error:e.message}));}return;
    }
    res.end('<div id="app"></div><script src="/bundle.js"></script>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  await remote.loadURL(base+'/first');
  ui=new BrowserWindow({show:false,width:1000,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const errors=[];ui.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message);});await ui.loadURL(base);
  const evalUI=code=>ui.webContents.executeJavaScript(code);
  await until(()=>evalUI("!!document.querySelector('button')"));
  await evalUI("[...document.querySelectorAll('button')].find(b=>b.textContent==='Open retained browser').click()");
  await until(()=>evalUI("!!document.querySelector('img')"));
  async function clickRemote(selector){
    const point=await remote.webContents.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await evalUI(`(()=>{const img=document.querySelector('img'),r=img.getBoundingClientRect();img.setPointerCapture=()=>{};for(const type of ['pointerdown','pointerup'])img.dispatchEvent(new PointerEvent(type,{pointerId:1,bubbles:true,clientX:r.left+${point.x}/640*r.width,clientY:r.top+${point.y}/480*r.height}));})()`);
  }
  await clickRemote('button');await until(()=>remote.webContents.getURL().endsWith('/second'));
  await until(()=>evalUI("document.querySelector('section').textContent.includes('Second page')"));
  await clickRemote('#field');
  // Type immediately, while the click's screenshot is still in flight.
  await evalUI("for(const key of 'Hello')document.querySelector('img').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))");
  await until(()=>remote.webContents.executeJavaScript("document.getElementById('field').value==='Hello'"));
  await evalUI("(()=>{const data=new DataTransfer();data.setData('text/plain',' world 😀');document.querySelector('img').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()");
  await until(()=>remote.webContents.executeJavaScript("document.getElementById('field').value==='Hello world 😀'"));
  const inspectionModule={exports:{}};
  new Function('module',transformSync(fs.readFileSync(path.join(root,'services/ai-runtime/publicFormInspection.ts'),'utf8'),{loader:'ts',format:'cjs'}).code)(inspectionModule);
  const inspection=inspectionModule.exports;
  async function checkChallenge(html,blocked){
    await remote.webContents.executeJavaScript(`document.body.innerHTML=${JSON.stringify(html)}`);
    const evidence=await remote.webContents.executeJavaScript(inspection.PAGE_EVIDENCE_SCRIPT);
    const forms=await remote.webContents.executeJavaScript(inspection.PUBLIC_FORMS_SCRIPT);
    assert.equal(evidence.blockers.some(b=>b.includes('CAPTCHA')),blocked);
    for(const form of forms)assert.equal(form.blocked.some(b=>b.includes('CAPTCHA')),blocked);
    assert.ok(!JSON.stringify({evidence,forms}).includes('synthetic-response-token'));
  }
  const formStart='<h1>Submit listing</h1><form method="post"><label>Website<input type="url" name="website"></label><button>Submit listing</button>';
  await checkChallenge(formStart+'<div class="g-recaptcha" style="width:300px;height:80px"></div></form>',true);
  await checkChallenge(formStart+'<div class="g-recaptcha" style="width:300px;height:80px"></div><textarea name="g-recaptcha-response" hidden>synthetic-response-token</textarea></form>',false);
  await checkChallenge(formStart+'<input type="hidden" name="g-recaptcha-response"></form><div class="grecaptcha-badge"><iframe src="about:blank#captcha"></iframe></div>',false);
  await checkChallenge(formStart+'<div class="g-recaptcha" style="width:300px;height:80px"></div><textarea name="g-recaptcha-response" hidden>synthetic-response-token</textarea></form><iframe src="about:blank#captcha-bframe"></iframe>',true);
  await remote.webContents.executeJavaScript(`document.body.innerHTML='<script data-update-uri="/livewire/update"><\/script><div wire:id="component-1"><h1>Submit a Listing</h1><p>This creates your account. Free listing.</p><label>Email<input type="email" wire:model="email"></label><label>Password<input type="password" wire:model="password"></label><label>Description<textarea wire:model="description"></textarea></label><button type="button" wire:click="goToReview">Continue to Review</button></div>'`);
  const reactiveForms=await remote.webContents.executeJavaScript(inspection.PUBLIC_FORMS_SCRIPT);
  assert.equal(reactiveForms.length,1);
  assert.equal(reactiveForms[0].transport.kind,'livewire');
  assert.equal(reactiveForms[0].buttons[0].transportMethod,'goToReview');
  assert.equal(reactiveForms[0].fields[0].name,'email');
  await remote.webContents.executeJavaScript(`document.body.innerHTML='<script data-update-uri="/livewire/update"><\/script><div wire:id="component-1"><h1>Review Listing</h1><p>Free listing. Review your details.</p><button type="button" wire:click="submitListing">Submit listing</button></div>'`);
  const reviewForms=await remote.webContents.executeJavaScript(inspection.PUBLIC_FORMS_SCRIPT.replace('const inFlow = false;','const inFlow = true;'));
  assert.equal(reviewForms.length,1);assert.equal(reviewForms[0].fields.length,0);assert.equal(reviewForms[0].buttons[0].transportMethod,'submitListing');
  await remote.webContents.executeJavaScript(`document.body.innerHTML='<h1>Submit Listing</h1><form method="post"><div contenteditable="true" role="textbox" aria-label="Description">Approved copy</div><label><input type="checkbox" required checked>Terms</label><input type="file" name="logo" accept="image/png"><button>Submit</button></form>'`);
  const richForms=await remote.webContents.executeJavaScript(inspection.PUBLIC_FORMS_SCRIPT);
  assert.equal(richForms[0].fields.find(field=>field.type==='richtext').label,'Description');
  assert.equal(richForms[0].fields.find(field=>field.type==='checkbox').checked,true);
  assert.equal(richForms[0].fields.find(field=>field.type==='file').accept,'image/png');
  const receiptModule={exports:{}};
  new Function('module',transformSync(fs.readFileSync(path.join(root,'src/lib/submissions/receiptInspection.ts'),'utf8'),{loader:'ts',format:'cjs'}).code)(receiptModule);
  await remote.webContents.executeJavaScript(`document.body.innerHTML='<h1>My account</h1><a href="/account/listings">My listings</a><article><a href="/community/ours">Our Company</a><span>Pending review</span></article><article><a href="/community/other">Other Company</a><span>Published</span></article><input type="password" value="private-fixture-password">'`);
  const receiptData=await remote.webContents.executeJavaScript(receiptModule.exports.RECEIPT_INSPECTION_SCRIPT);
  assert.equal(receiptModule.exports.confirmedReceiptEntry(receiptData,'Our Company','https://company.example/'),'Our Company: Pending review');
  assert.equal(receiptModule.exports.confirmedReceiptEntry(receiptData,'Missing Company','https://missing.example/'),null);
  assert.ok(!JSON.stringify(receiptData).includes('private-fixture-password'));
  assert.equal(await evalUI("[...document.querySelectorAll('button')].find(b=>b.textContent==='Fit to window').getAttribute('aria-pressed')"),'true');
  await evalUI("[...document.querySelectorAll('button')].find(b=>b.textContent==='Expand browser').click()");
  await until(()=>evalUI("!![...document.querySelectorAll('button')].find(b=>b.textContent==='Exit expanded view')"));
  assert.equal(await evalUI("document.querySelector('.submission-browser').parentElement===document.body"),true);
  await evalUI("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await until(()=>evalUI("!![...document.querySelectorAll('button')].find(b=>b.textContent==='Expand browser')"));
  holdFrame=true;
  await evalUI("[...document.querySelectorAll('button')].find(b=>b.textContent==='Refresh browser').click()");
  await until(()=>!!releaseFrame);
  assert.equal(await evalUI("[...document.querySelectorAll('button')].find(b=>b.textContent==='Continue automation').disabled"),false);
  await evalUI("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='Continue automation');b.click();b.click();})()");
  holdFrame=false;releaseFrame();
  await until(()=>terminalRequests===1);
  await delay(400);assert.equal(terminalRequests,1);
  assert.deepEqual(errors,[]);
  console.log('PASS: StrictMode mount, retained second page, field click, typing during screenshot, Unicode paste, challenge-state inspection, stable controls during refresh, single resume');
}
main().then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);}).finally(()=>server?.close());
