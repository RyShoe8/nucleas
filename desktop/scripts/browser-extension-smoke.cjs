const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');app.setPath('userData',path.join(root,'tmp/browser-fill-fixture'));
let server,window;
async function main(){
 await app.whenReady();server=http.createServer((_req,res)=>res.end('<h1>Submit company</h1><label>Company name<input id="company"></label><label>Website<input id="website" type="url"></label><label>Email<input id="email" type="email" value="human@example.com"></label><label>Description<textarea id="description"></textarea></label><label>Category<select id="category"><option value="">Choose</option><option value="games">Gaming</option></select></label><label>Password<input id="password" type="password"></label><label><input id="terms" type="checkbox" required>Terms</label><button id="submit" onclick="window.submitted=true">Submit</button>'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${server.address().port}/form`;
 window=new BrowserWindow({show:false,width:1000,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});await window.loadURL(url);
 const run=code=>window.webContents.executeJavaScript(code);
 // Mirror the service worker injection. The matching rules are trusted extension code.
 const fill=['packet.js','fill.js'].map(file=>fs.readFileSync(path.join(root,'browser-extension',file),'utf8').replace(/^export /gm,'')).join('\n')
   +'\nconst startFill=entry=>fillPrepared(entry,Date.now()+30000,false,false,listingFieldGroups);';
 const packet={version:1,title:'Our company',url,fields:[{label:'Company / website name',value:'Our Company'},{label:'Website URL',value:'https://company.example/'},{label:'Contact email',value:'team@company.example'},{label:'Description',value:'Approved company description.'},{label:'Primary category',value:'Gaming'},{label:'Password',value:'never-fill-this'}]};
 const result=await run(`(()=>{${fill};return startFill(${JSON.stringify(packet)});})()`);
 assert.equal(result.filled,4);assert.equal(result.preserved,1);
 assert.deepEqual(await run("[company.value,website.value,email.value,description.value,category.value,password.value,terms.checked,!!window.submitted]"),['Our Company','https://company.example/','human@example.com','Approved company description.','games','',false,false]);
 // A human clears an autofilled field: neither observer nor Fill this step may undo it.
 await run("document.getElementById('company').value='';document.getElementById('company').dispatchEvent(new Event('input',{bubbles:true}))");
 await run("document.getElementById('nucleas-form-assistant').dispatchEvent(new CustomEvent('nucleas-refill'))");
 assert.equal(await run("document.getElementById('company').value"),'');
 await run("document.getElementById('nucleas-form-assistant').dispatchEvent(new CustomEvent('nucleas-forget'))");
 assert.equal(await run("!!document.getElementById('nucleas-form-assistant')"),false);
 await run(`document.body.innerHTML='<form><label>Name<input name="job_title"></label><label for="job_description">Description</label><textarea hidden id="job_description"></textarea><iframe id="job_description_ifr"></iframe><button>Submit listing</button></form>';
 document.querySelector('iframe').contentDocument.body.contentEditable='true';`);
 const framed=await run(`(()=>{${fill};return startFill(${JSON.stringify(packet)});})()`);
 assert.equal(framed.filled,2,JSON.stringify([framed,await run("[document.querySelector('input').value,document.querySelector('iframe').contentDocument.body.innerText]")]));
 assert.equal(await run("document.querySelector('iframe').contentDocument.body.innerText"),'Approved company description.');
 await run("document.getElementById('nucleas-form-assistant').dispatchEvent(new CustomEvent('nucleas-forget'))");
 const mismatch=await run(`(()=>{${fill};return startFill(${JSON.stringify({...packet,url:'https://other.example/'})});})()`);assert.equal(mismatch.filled,0);
 // Observe the assistant inside this isolated test page only.
 await run(`const attach=Element.prototype.attachShadow;
   Element.prototype.attachShadow=function(options){
     const shadow=attach.call(this,options);
     if(this.id==='nucleas-form-assistant')window.assistant=shadow;
     return shadow;
   };void 0;`);
 const automatic={...packet,execute:true,target:'https://company.example/'};
 const startAutomatic=async html=>run(`(()=>{
   document.getElementById('nucleas-form-assistant')?.dispatchEvent(new CustomEvent('nucleas-forget'));
   document.body.innerHTML=${JSON.stringify(html)};
   window.steps=[];
   const chrome={runtime:{sendMessage:async message=>{window.steps.push(message.event);return {ok:true};}}};
   ${fill}
   return startFill(${JSON.stringify(automatic)});
 })()`);
 const listing=`<form method="post" onsubmit="event.preventDefault();document.body.innerHTML='&lt;h5&gt;Listing submitted successfully. Your listing will be visible once approved.&lt;/h5&gt;'">Free listing<label>Website<input type="url" name="website"></label><button>Submit listing</button></form>`;
 // Wait for the page decision. A fixed sleep can check before the browser
 // has settled, passing an unsafe form or missing a genuine receipt.
 async function waitForDecision(expected){
   const deadline=Date.now()+15000;
   let note;
   do{
     note=await run("window.assistant.querySelector('small')?.textContent || ''");
     if(expected.test(note))return;
     await new Promise(resolve=>setTimeout(resolve,100));
   }while(Date.now()<deadline);
   assert.match(note,expected);
 }
 await startAutomatic(listing);
 await waitForDecision(/Saved in Nucleas/);
 assert.deepEqual(await run('window.steps'),['reserve','pending']);
 await startAutomatic(listing.replace('Free listing','Paid listing $50'));
 await waitForDecision(/Review pricing/);
 assert.deepEqual(await run('window.steps'),[]);
 await startAutomatic(listing.replace('Free listing','Free listing<div class="g-recaptcha">Human check</div>'));
 await waitForDecision(/Complete the security check/);
 assert.deepEqual(await run('window.steps'),[]);
 const wizard=listing.replace('Submit listing','Next').replace(/onsubmit="[^"]+"/, `onsubmit="event.preventDefault();this.querySelector('button').innerText='Submit listing';this.onsubmit=event=>{event.preventDefault();document.body.innerHTML='&lt;h3&gt;Listing received&lt;/h3&gt;'}"`);
 await startAutomatic(wizard);
 await waitForDecision(/Saved in Nucleas/);
 assert.deepEqual(await run('window.steps'),['advance','reserve','received']);
 console.log('PASS: local wizard, pending and received receipts, human checks, paid listing stop');
 console.log('PASS: prepared text/selects, existing values, trusted human edits, no password/consent/submission, cleanup and origin confinement');
}
main().then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)}).finally(()=>server?.close());
