const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');app.setPath('userData',path.join(root,'tmp/browser-fill-fixture'));
let server,window;
async function main(){
 await app.whenReady();server=http.createServer((_req,res)=>res.end('<h1>Submit company</h1><label>Company name<input id="company"></label><label>Website<input id="website" type="url"></label><label>Email<input id="email" type="email" value="human@example.com"></label><label>Description<textarea id="description"></textarea></label><label>Category<select id="category"><option value="">Choose</option><option value="games">Gaming</option></select></label><label>Password<input id="password" type="password"></label><label><input id="terms" type="checkbox" required>Terms</label><button id="submit" onclick="window.submitted=true">Submit</button>'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${server.address().port}/form`;
 window=new BrowserWindow({show:false,width:1000,height:900,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});await window.loadURL(url);
 const run=code=>window.webContents.executeJavaScript(code);
 const fill=fs.readFileSync(path.join(root,'browser-extension/fill.js'),'utf8').replace('export function','function');
 const packet={version:1,title:'Our company',url,fields:[{label:'Company / website name',value:'Our Company'},{label:'Website URL',value:'https://company.example/'},{label:'Contact email',value:'team@company.example'},{label:'Description',value:'Approved company description.'},{label:'Primary category',value:'Gaming'},{label:'Password',value:'never-fill-this'}]};
 const result=await run(`(()=>{${fill};return fillPrepared(${JSON.stringify(packet)});})()`);
 assert.equal(result.filled,4);assert.equal(result.preserved,1);
 assert.deepEqual(await run("[company.value,website.value,email.value,description.value,category.value,password.value,terms.checked,!!window.submitted]"),['Our Company','https://company.example/','human@example.com','Approved company description.','games','',false,false]);
 // A human clears an autofilled field: neither observer nor Fill this step may undo it.
 await run("document.getElementById('company').value='';document.getElementById('company').dispatchEvent(new Event('input',{bubbles:true}))");
 await run("document.getElementById('nucleas-form-assistant').dispatchEvent(new CustomEvent('nucleas-refill'))");
 assert.equal(await run("document.getElementById('company').value"),'');
 await run("document.getElementById('nucleas-form-assistant').dispatchEvent(new CustomEvent('nucleas-forget'))");
 assert.equal(await run("!!document.getElementById('nucleas-form-assistant')"),false);
 const mismatch=await run(`(()=>{${fill};return fillPrepared(${JSON.stringify({...packet,url:'https://other.example/'})});})()`);assert.equal(mismatch.filled,0);
 console.log('PASS: prepared text/selects, existing values, trusted human edits, no password/consent/submission, cleanup and origin confinement');
}
main().then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)}).finally(()=>server?.close());
