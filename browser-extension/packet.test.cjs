const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context={URL};vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'packet.js'),'utf8').replaceAll('export ','')+'\nthis.valid=validPacket;',context);
const packet={version:1,title:'Example',url:'https://directory.example/add',fields:[{label:'Company',value:'Example'}]};
test('accepts bounded prepared fields and rejects secret or private destinations',()=>{
 assert.equal(context.valid(packet),true);
 for(const url of ['http://directory.example','https://user:pass@directory.example','https://127.0.0.1/','https://localhost/','file:///secret','https://host.local/','https://[::1]/','https://example.com:8080'])assert.equal(context.valid({...packet,url}),false,url);
 assert.equal(context.valid({...packet,fields:[{label:'Password',value:'secret'}]}),false);
 assert.equal(context.valid({...packet,fields:[{label:'Company',value:'x'.repeat(10001)}]}),false);
 assert.equal(context.valid({...packet,fields:Array(41).fill(packet.fields[0])}),false);
});
test('manifest grants no blanket destination access or cookie privileges',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'manifest.json'),'utf8'));
 assert.equal(manifest.manifest_version,3);assert.deepEqual(manifest.host_permissions,['https://nucleas.app/*']);
 assert.ok(!manifest.permissions.includes('cookies'));assert.ok(!manifest.permissions.includes('debugger'));
 assert.deepEqual(manifest.content_scripts[0].matches,['https://nucleas.app/desktop/form-fill/index.html*']);
});
