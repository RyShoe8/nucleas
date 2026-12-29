const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('stops before sending on late pricing, rejected uploads, changed choices and user edits', {skip:!process.env.TEST_CHROME_PATH},async()=>{
  const {chromium}=require(require.resolve('playwright',{paths:[path.join(__dirname,'../services/ai-runtime')]}));
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROME_PATH});
  const source=['packet.js','fill.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8').replaceAll('export ','')).join('\n');
  try {
    const page=await browser.newPage();
    const writes=[];
    await page.route('**/*',route=>{
      if(route.request().method()==='POST')writes.push(route.request().url());
      return route.fulfill({contentType:'text/html',body:'<form method="post" action="/submit"><p>Free listing</p><label>Website URL<input type="url" name="website" required></label><label>Category<select name="category" required><option value="">Choose</option><option value="42">Gaming</option></select></label><button>Submit listing</button></form>'});
    });
    for(const mode of ['price','file','changed','interrupted']){
      await page.goto('https://fixture.invalid/'+mode);
      await page.evaluate(()=>{
        window.events=[];
        window.chrome.runtime={sendMessage:async msg=>{window.events.push(msg);return {ok:true}}};
        const attach=Element.prototype.attachShadow;
        Element.prototype.attachShadow=function(){return attach.call(this,{mode:'open'})};
      });
      await page.evaluate(source+'\nfillPrepared({execute:true,title:"Fixture",url:location.href,target:"https://business.org/",fields:[{label:"Website",value:"https://business.org/"},{label:"Category",value:"Gaming"}]},Date.now()+30000,false,false,listingFieldGroups)');
      if(mode==='interrupted'){
        await page.locator('input').fill('https://changed.example/');
      }else await page.evaluate(mode=>{
        const form=document.querySelector('form');
        if(mode==='price')form.querySelector('p').textContent='Free listing + $20 payment required';
        if(mode==='file')form.insertAdjacentHTML('beforeend','<div role="alert">Screenshot rejected</div>');
        if(mode==='changed')form.querySelector('[value="42"]').textContent='Real estate';
      },mode);
      const assistant=page.locator('#nucleas-form-assistant');
      if(mode==='changed')await assistant.locator('li').filter({hasText:/changed/}).waitFor({state:'attached',timeout:2500});
      else await assistant.locator('small').filter({hasText:mode==='price'?/pricing/:mode==='file'?/flagged/:/you have control/i}).waitFor({timeout:3500});
      await page.waitForTimeout(mode==='interrupted'?1450:450);
      assert.equal(await page.evaluate(()=>window.events.some(e=>e.event==='reserve')),false,mode);
      if(mode==='interrupted')assert.equal(await page.locator('input').inputValue(),'https://changed.example/');
      assert.deepEqual(writes,[]);
    }
  }finally{await browser.close()}
});

test('matches public facts and late grouped choices, preserves edits and stops on changed destinations', {skip:!process.env.TEST_CHROME_PATH},async()=>{
  const {chromium}=require(require.resolve('playwright',{paths:[path.join(__dirname,'../services/ai-runtime')]}));
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROME_PATH});
  try {
    const page=await browser.newPage();
    const posts=[];
    const options=Array.from({length:440},(_,i)=>'<option value="v'+i+'">'+(i===264?'Gambling':'Topic '+i)+'</option>').join('');
    await page.route('**/*',route=>{
      if(route.request().method()==='POST')posts.push(route.request().url());
      return route.fulfill({contentType:'text/html',body:'<form method="post" action="/submit">Free listing.'+
        '<label>Website<input name="website" type="url" required></label><label>Company name<input name="companyname" required></label>'+
        '<label>Description<textarea required name="description"></textarea></label><label>Category<select name="vcat" required><option value="">Choose</option>'+
        '<optgroup label="Recreation">'+options+'</optgroup></select></label><input name="region" required value="Existing"><button>Submit listing</button></form>'});
    });
    const source=['packet.js','fill.js'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8').replaceAll('export ','')).join('\n');
    const fill=()=>page.evaluate(source+'\nfillPrepared({url:location.href,title:"Test",fields:[{label:"Business name",value:"Business"},{label:"Website URL",value:"https://business.org/"},{label:"Description",value:"Approved copy"},{label:"Category",value:"Recreation > Gambling"}]},Date.now()+60000,false,false,listingFieldGroups)');
    await page.goto('https://fixture.invalid/');
    const report=await fill();
    assert.equal(report.filled,4);
    assert.equal(report.preserved,1);
    assert.deepEqual(report.missing,[]);
    assert.equal(await page.locator('select').inputValue(),'v264');
    await page.reload();
    await page.evaluate(()=>document.querySelector('input').oninput=()=>{document.forms[0].action='/different'});
    assert.equal((await fill()).filled,1);
    assert.equal(await page.locator('textarea').inputValue(),'');
    await page.reload();
    await page.evaluate(()=>document.querySelector('optgroup').label='Paid');
    const blocked=await fill();
    assert.equal(await page.locator('select').inputValue(),'');
    assert.equal(blocked.filled,3);
    assert.equal(posts.length,0);
  } finally {await browser.close()}
});

test('Escape in the assistant and real page edits cancel automatic navigation', {skip:!process.env.TEST_CHROME_PATH},async()=>{
  const {chromium}=require(require.resolve('playwright',{paths:[path.join(__dirname,'../services/ai-runtime')]}));
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROME_PATH});
  try {
    const page=await browser.newPage();
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<a href="/new">Submit a project</a><input id="editor"><form action="/send" method="post">Free listing<input name="website" type="url"><textarea name="pitch" required></textarea><button>Submit listing</button></form>'}));
    await page.goto('https://fixture.invalid/');
    await page.evaluate(()=>{
      window.events=[];
      window.chrome.runtime={sendMessage:async msg=>{window.events.push(msg);return {ok:true}}};
      const attach=Element.prototype.attachShadow;
      Element.prototype.attachShadow=function(){return attach.call(this,{mode:'open'})};
    });
    const source=fs.readFileSync(path.join(__dirname,'fill.js'),'utf8').replace('export function','function');
    await page.evaluate(source+'\nfillPrepared({url:location.href,title:"Test",fields:[{label:"Description",value:"Prepared text"},{label:"Website",value:"https://example.org/"}],target:"https://example.org/",execute:true})');
    await page.locator('#nucleas-form-assistant button').first().focus();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(950);
    assert.deepEqual(await page.evaluate(()=>window.events),[{type:'takeover',pause:true}]);
    await page.locator('#editor').click();
    await page.keyboard.type('My change');
    assert.equal(await page.locator('#editor').inputValue(),'My change');
    assert.equal(page.url(),'https://fixture.invalid/');
    await page.locator('textarea').click();
    const picker=page.locator('#nucleas-form-assistant select');
    await picker.focus({timeout:2500});
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('#nucleas-form-assistant button').last().click();
    await page.waitForFunction(()=>document.querySelector('textarea').value==='Prepared text',null,{timeout:2500});
    assert.equal(await page.locator('#editor').inputValue(),'My change');
    assert.equal(await page.evaluate(()=>window.events.some(e=>e.event==='reserve')),false);
  } finally {await browser.close()}
});
